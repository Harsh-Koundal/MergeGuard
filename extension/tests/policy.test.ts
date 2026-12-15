import assert from "node:assert/strict";
import test from "node:test";
import {
  parseGitHubPullRequestPage,
  shouldHideGitHubMergeControls,
} from "../src/policy.ts";

test("recognizes only repository pull request paths with a bounded positive number", () => {
  assert.deepEqual(parseGitHubPullRequestPage("/octo/widgets/pull/27"), {
    owner: "octo",
    repo: "widgets",
    number: 27,
  });
  assert.equal(parseGitHubPullRequestPage("/settings/profile"), null);
  assert.equal(parseGitHubPullRequestPage("/octo/widgets/issues/27"), null);
  assert.equal(parseGitHubPullRequestPage("/octo/widgets/pull/0"), null);
  assert.equal(
    parseGitHubPullRequestPage("/octo/widgets/pull/9999999999"),
    null,
  );
});

test("scopes native merge control hiding to open managed protected pull requests", () => {
  assert.equal(
    shouldHideGitHubMergeControls({
      managed: true,
      protectedTarget: true,
      open: true,
    }),
    true,
  );
  assert.equal(
    shouldHideGitHubMergeControls({
      managed: false,
      protectedTarget: true,
      open: true,
    }),
    false,
  );
  assert.equal(
    shouldHideGitHubMergeControls({
      managed: true,
      protectedTarget: false,
      open: true,
    }),
    false,
  );
  assert.equal(
    shouldHideGitHubMergeControls({
      managed: true,
      protectedTarget: true,
      open: false,
    }),
    false,
  );
});
