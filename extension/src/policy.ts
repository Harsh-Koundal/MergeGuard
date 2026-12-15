import type { GitHubPullRequestPage } from "./protocol.js";

export function parseGitHubPullRequestPage(
  pathname: string,
): GitHubPullRequestPage | null {
  const match =
    /^\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})\/pull\/(\d+)\/?$/.exec(
      pathname,
    );
  if (!match || match[1] === "settings" || match[2] === "settings") return null;
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number < 1 || number > 999_999_999)
    return null;
  return { owner: match[1]!, repo: match[2]!, number };
}

export function shouldHideGitHubMergeControls(input: {
  managed: boolean;
  protectedTarget: boolean;
  open: boolean;
}) {
  return input.managed && input.protectedTarget && input.open;
}
