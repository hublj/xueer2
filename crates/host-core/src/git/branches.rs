//! Local branch listing, creation, and switching for the composer's Git panel.
//!
//! Everything here runs through `HardenedGit`: the caller supplies only a
//! branch name, and the name must pass both a shape check and git's own
//! `check-ref-format`. A switch can run checkout filters, so repository-defined
//! filter drivers are neutralised before the command starts.

use std::path::Path;

use serde::Serialize;

use super::executor::{GitOutput, HardenedGit};
use crate::session_worktrees::git::GitError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchList {
    /// Checked-out branch, or `None` when HEAD is detached.
    pub current: Option<String>,
    /// Local branch names, sorted by name.
    pub branches: Vec<String>,
    pub detached: bool,
}

/// Failures the panel can explain in plain language. Messages are stable
/// sentences because the renderer maps them onto localized copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BranchError {
    NotGit,
    InvalidName,
    Exists,
    NotFound,
    AlreadyCurrent,
    WorktreeConflict,
    InUse,
    GitUnavailable,
    Failed,
}

impl BranchError {
    pub fn message(self) -> &'static str {
        match self {
            Self::NotGit => "当前项目不是 git 仓库",
            Self::InvalidName => "分支名称不符合规则",
            Self::Exists => "这个分支已经存在",
            Self::NotFound => "要切换的分支不存在",
            Self::AlreadyCurrent => "当前已经在这个分支上",
            Self::WorktreeConflict => "当前有未提交的改动，和要切换的分支冲突",
            Self::InUse => "这个分支正在另一个工作目录中使用，无法切换",
            Self::GitUnavailable => "找不到 git 可执行文件，请确认已安装 git",
            Self::Failed => "分支操作失败，请稍后重试",
        }
    }
}

fn map_git_error(error: GitError) -> BranchError {
    match error {
        GitError::Missing => BranchError::GitUnavailable,
        _ => BranchError::Failed,
    }
}

async fn run_output(
    git: &HardenedGit,
    dir: &Path,
    args: &[&str],
) -> Result<GitOutput, BranchError> {
    git.output_screened(dir, args).await.map_err(map_git_error)
}

async fn require_repo(git: &HardenedGit, dir: &Path) -> Result<(), BranchError> {
    let output = run_output(git, dir, &["rev-parse", "--is-inside-work-tree"]).await?;
    if output.success() && output.stdout.trim() == "true" {
        Ok(())
    } else {
        Err(BranchError::NotGit)
    }
}

/// List local branches and the checked-out branch.
pub async fn list_branches(
    git: &HardenedGit,
    project: &Path,
) -> Result<GitBranchList, BranchError> {
    require_repo(git, project).await?;
    let head = run_output(git, project, &["symbolic-ref", "--quiet", "HEAD"]).await?;
    let current = if head.success() {
        head.stdout
            .trim()
            .strip_prefix("refs/heads/")
            .map(str::to_string)
    } else {
        None
    };
    let listed = run_output(
        git,
        project,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
    )
    .await?;
    if !listed.success() {
        return Err(BranchError::Failed);
    }
    let mut branches: Vec<String> = listed
        .stdout
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect();
    // An unborn HEAD names a branch that has no ref yet. Show it so the panel
    // can tell the user where the next commit will land.
    if let Some(name) = &current {
        if !branches.iter().any(|listed| listed == name) {
            branches.push(name.clone());
        }
    }
    branches.sort();
    Ok(GitBranchList {
        detached: current.is_none(),
        current,
        branches,
    })
}

/// Shape checks that must pass before git sees the name. `git check-ref-format
/// --branch` expands `@{-1}` shorthand, so that marker is refused here first.
fn name_shape_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('-')
        && !name.contains("@{")
        && !name.chars().any(|ch| ch.is_control() || ch.is_whitespace())
}

async fn validate_name(git: &HardenedGit, dir: &Path, name: &str) -> Result<(), BranchError> {
    if !name_shape_ok(name) {
        return Err(BranchError::InvalidName);
    }
    // The name is validated by a pure format check, then passed as an operand
    // after `--branch`, which never creates anything.
    let output = run_output(git, dir, &["check-ref-format", "--branch", name]).await?;
    if output.success() {
        Ok(())
    } else {
        Err(BranchError::InvalidName)
    }
}

/// Translate git's checkout failures into the states the panel explains.
fn classify_switch_failure(output: &GitOutput) -> BranchError {
    let text = output.stderr.to_ascii_lowercase();
    if text.contains("would be overwritten")
        || text.contains("please commit your changes")
        || text.contains("please move or remove")
        || text.contains("local changes")
    {
        return BranchError::WorktreeConflict;
    }
    if text.contains("already used by worktree") {
        return BranchError::InUse;
    }
    if text.contains("already exists") {
        return BranchError::Exists;
    }
    if text.contains("not a valid branch")
        || text.contains("invalid reference")
        || text.contains("did not match any")
    {
        return BranchError::NotFound;
    }
    BranchError::Failed
}

/// Run `switch` with repository-defined filter drivers replaced by no-ops, so a
/// checkout cannot execute a command the repository's config names.
async fn run_switch(
    git: &HardenedGit,
    dir: &Path,
    args: &[&str],
) -> Result<GitOutput, BranchError> {
    let overrides = git
        .driver_overrides(dir, args)
        .await
        .map_err(|_| BranchError::Failed)?;
    let config = overrides.unwrap_or_default();
    git.output_with_config(dir, &config, args)
        .await
        .map_err(map_git_error)
}

/// Create a branch at HEAD and switch to it.
pub async fn create_and_switch_branch(
    git: &HardenedGit,
    project: &Path,
    raw_name: &str,
) -> Result<GitBranchList, BranchError> {
    require_repo(git, project).await?;
    let name = raw_name.trim();
    validate_name(git, project, name).await?;
    let existing = run_output(
        git,
        project,
        &[
            "show-ref",
            "--verify",
            "--quiet",
            &format!("refs/heads/{name}"),
        ],
    )
    .await?;
    if existing.success() {
        return Err(BranchError::Exists);
    }
    let output = run_switch(git, project, &["switch", "--no-guess", "-c", name]).await?;
    if !output.success() {
        return Err(classify_switch_failure(&output));
    }
    list_branches(git, project).await
}

/// Switch to an existing local branch.
pub async fn switch_branch(
    git: &HardenedGit,
    project: &Path,
    raw_name: &str,
) -> Result<GitBranchList, BranchError> {
    require_repo(git, project).await?;
    let name = raw_name.trim();
    validate_name(git, project, name).await?;
    let current = list_branches(git, project).await?;
    if current.current.as_deref() == Some(name) {
        return Err(BranchError::AlreadyCurrent);
    }
    if !current.branches.iter().any(|branch| branch == name) {
        return Err(BranchError::NotFound);
    }
    let output = run_switch(git, project, &["switch", "--no-guess", name]).await?;
    if !output.success() {
        return Err(classify_switch_failure(&output));
    }
    list_branches(git, project).await
}
