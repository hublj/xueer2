//! Integration tests for local branch listing, creation, and switching.
//!
//! The panel promises two things: creating a branch never lands anywhere but
//! the new branch, and a switch never throws away uncommitted work.

use std::path::Path;

use super::branches::{create_and_switch_branch, list_branches, switch_branch, BranchError};
use super::executor::HardenedGit;

fn git_available() -> bool {
    std::process::Command::new("git")
        .arg("--version")
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn run_git(dir: &Path, args: &[&str]) -> String {
    let output = std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .expect("git runs");
    assert!(
        output.status.success(),
        "git {args:?} failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).into_owned()
}

fn init_repo(dir: &Path) {
    run_git(dir, &["init", "--initial-branch=main"]);
    run_git(dir, &["config", "user.email", "branches@example.invalid"]);
    run_git(dir, &["config", "user.name", "Branch Test"]);
    std::fs::write(dir.join("README.md"), "# branches\n").unwrap();
    run_git(dir, &["add", "README.md"]);
    run_git(dir, &["commit", "-m", "init"]);
}

fn current_branch(dir: &Path) -> String {
    run_git(dir, &["symbolic-ref", "--short", "HEAD"])
        .trim()
        .to_string()
}

#[tokio::test]
async fn lists_local_branches_and_current_branch() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    init_repo(dir.path());
    run_git(dir.path(), &["branch", "feature/login"]);

    let listed = list_branches(&HardenedGit::new(), dir.path())
        .await
        .unwrap();
    assert_eq!(listed.current.as_deref(), Some("main"));
    assert_eq!(listed.branches, vec!["feature/login", "main"]);
    assert!(!listed.detached);
}

#[tokio::test]
async fn creates_and_switches_to_a_new_branch() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    init_repo(dir.path());

    let listed = create_and_switch_branch(&HardenedGit::new(), dir.path(), "feature/new")
        .await
        .unwrap();
    assert_eq!(listed.current.as_deref(), Some("feature/new"));
    assert!(listed.branches.contains(&"feature/new".to_string()));
    assert!(listed.branches.contains(&"main".to_string()));
    assert_eq!(current_branch(dir.path()), "feature/new");
}

#[tokio::test]
async fn switches_between_existing_branches() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    init_repo(dir.path());
    run_git(dir.path(), &["branch", "side"]);

    let listed = switch_branch(&HardenedGit::new(), dir.path(), "side")
        .await
        .unwrap();
    assert_eq!(listed.current.as_deref(), Some("side"));
    assert_eq!(current_branch(dir.path()), "side");

    let back = switch_branch(&HardenedGit::new(), dir.path(), "main")
        .await
        .unwrap();
    assert_eq!(back.current.as_deref(), Some("main"));
    assert_eq!(current_branch(dir.path()), "main");
}

#[tokio::test]
async fn rejects_names_git_does_not_accept() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    init_repo(dir.path());
    let git = HardenedGit::new();
    for name in [
        "",
        "-dash",
        "has space",
        "a..b",
        "HEAD",
        "@{-1}",
        "bad~name",
        "trailing/",
        "double//slash",
        ".hidden",
    ] {
        let error = create_and_switch_branch(&git, dir.path(), name)
            .await
            .unwrap_err();
        assert_eq!(error, BranchError::InvalidName, "{name:?} must be refused");
    }
    assert_eq!(current_branch(dir.path()), "main");
}

#[tokio::test]
async fn rejects_existing_current_and_unknown_branches() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    init_repo(dir.path());
    run_git(dir.path(), &["branch", "side"]);
    let git = HardenedGit::new();

    assert_eq!(
        create_and_switch_branch(&git, dir.path(), "side")
            .await
            .unwrap_err(),
        BranchError::Exists
    );
    assert_eq!(
        switch_branch(&git, dir.path(), "main").await.unwrap_err(),
        BranchError::AlreadyCurrent
    );
    assert_eq!(
        switch_branch(&git, dir.path(), "missing")
            .await
            .unwrap_err(),
        BranchError::NotFound
    );
}

#[tokio::test]
async fn a_conflicting_uncommitted_change_is_refused_not_overwritten() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    init_repo(dir.path());
    let git = HardenedGit::new();
    // `side` has a different README; switching back to main with that file
    // edited locally would overwrite the edit.
    run_git(dir.path(), &["switch", "-c", "side"]);
    std::fs::write(dir.path().join("README.md"), "side version\n").unwrap();
    run_git(dir.path(), &["commit", "-am", "side change"]);
    run_git(dir.path(), &["switch", "main"]);
    std::fs::write(dir.path().join("README.md"), "uncommitted work\n").unwrap();

    let error = switch_branch(&git, dir.path(), "side").await.unwrap_err();
    assert_eq!(error, BranchError::WorktreeConflict);
    assert_eq!(current_branch(dir.path()), "main");
    assert_eq!(
        std::fs::read_to_string(dir.path().join("README.md")).unwrap(),
        "uncommitted work\n"
    );
}

#[tokio::test]
async fn an_empty_repository_can_create_and_switch_to_its_first_branch() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    run_git(dir.path(), &["init", "--initial-branch=main"]);
    let git = HardenedGit::new();

    let before = list_branches(&git, dir.path()).await.unwrap();
    assert_eq!(before.current.as_deref(), Some("main"));
    assert_eq!(before.branches, vec!["main"]);

    let after = create_and_switch_branch(&git, dir.path(), "start")
        .await
        .unwrap();
    assert_eq!(after.current.as_deref(), Some("start"));
    assert_eq!(current_branch(dir.path()), "start");
}

#[tokio::test]
async fn a_detached_head_reports_no_current_branch() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    init_repo(dir.path());
    run_git(dir.path(), &["checkout", "--detach", "HEAD"]);
    let listed = list_branches(&HardenedGit::new(), dir.path())
        .await
        .unwrap();
    assert!(listed.detached);
    assert_eq!(listed.current, None);
    assert_eq!(listed.branches, vec!["main"]);
}

#[tokio::test]
async fn a_plain_folder_is_not_a_repository() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let git = HardenedGit::new();
    assert_eq!(
        list_branches(&git, dir.path()).await.unwrap_err(),
        BranchError::NotGit
    );
    assert_eq!(
        create_and_switch_branch(&git, dir.path(), "x")
            .await
            .unwrap_err(),
        BranchError::NotGit
    );
}

#[tokio::test]
async fn repository_hooks_do_not_run_during_create_or_switch() {
    if !git_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    init_repo(dir.path());
    let marker = dir.path().join("hook-ran");
    let marker_for_sh = marker.display().to_string().replace('\\', "/");
    for hook in ["post-checkout", "post-rewrite"] {
        let script = dir.path().join(".git/hooks").join(hook);
        std::fs::write(
            &script,
            format!("#!/bin/sh\necho {hook} >> '{marker_for_sh}'\nexit 1\n"),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    let git = HardenedGit::new();
    create_and_switch_branch(&git, dir.path(), "hooked")
        .await
        .unwrap();
    switch_branch(&git, dir.path(), "main").await.unwrap();
    assert!(
        !marker.exists(),
        "a repository hook ran during a branch command"
    );
}
