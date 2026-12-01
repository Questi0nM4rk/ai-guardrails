# Design

## Where a side stands

Today `withCommitTree` and `withIndexTree` check a tree out into `<scratch>/` and hand that
directory to the checkers. Now the tree is checked out into `<scratch><root>`, where `<root>` is
the checkout's absolute path: for `/home/me/work/hook-kit` the side is
`<scratch>/home/me/work/hook-kit`. Each directory on the way down, `<scratch>/`,
`<scratch>/home`, `<scratch>/home/me`, `<scratch>/home/me/work`, holds one symlink per entry of the
real directory at that level, the one entry that continues the path left out. So from the side,
`../shell-ast` is `<scratch>/home/me/work/shell-ast`, a symlink to `/home/me/work/shell-ast`.

Nothing is parsed: any relative path any tool follows resolves as it does from the checkout. An
absolute path already did. What a side holds is unchanged, and the ignored inputs (`linkInputs`)
are linked in as before.

## Failure

A directory on the path that cannot be listed stops the run as `blocked`, naming the directory: a
side without that level's entries would measure a tree the checkout does not see. Removing the
scratch directory unlinks each symlink and never follows it.

## Cost

One `readdir` and one symlink per entry for each directory on the path, twice per run: for a
checkout under a home directory of about 115 entries, a few hundred symlinks, created in
milliseconds.

## What stays outside

A file the tree ignores stays out of both sides, as before. A Go project's `go.work` is ignored by
the `.gitignore` init writes, because a workspace is one checkout's setting: a commit whose
`go.mod` needs the workspace to build does not build for anyone else, so its sides are measured
without it. A relative `replace` in `go.mod` is part of the commit and resolves.
