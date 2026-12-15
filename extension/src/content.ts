import {
  parseGitHubPullRequestPage,
  shouldHideGitHubMergeControls,
} from "./policy.js";
import type {
  ExtensionResponse,
  GitHubPullRequestPage,
  MergeResponse,
  PullRequestContext,
} from "./protocol.js";

const MERGE_SELECTOR = [
  "button[data-testid='pr-merge-button']",
  "button[aria-label='Merge pull request']",
  "button[aria-label^='Merge pull request ']",
  "button[aria-label='Squash and merge']",
  "button[aria-label^='Squash and merge ']",
  "button[aria-label='Rebase and merge']",
  "button[aria-label^='Rebase and merge ']",
  "button[aria-label='Choose a merge method']",
].join(",");

type HiddenControl = {
  element: HTMLElement;
  hidden: boolean | "until-found";
  display: string;
  priority: string;
};
const hiddenControls = new Map<HTMLElement, HiddenControl>();
let panelHost: HTMLElement | null = null;
let lastPath = "";
let activePage: GitHubPullRequestPage | null = null;
let refreshVersion = 0;
let busy = false;
let latestContext: PullRequestContext | null = null;

function restoreMergeControls() {
  for (const {
    element,
    hidden,
    display,
    priority,
  } of hiddenControls.values()) {
    element.hidden = hidden;
    if (display) element.style.setProperty("display", display, priority);
    else element.style.removeProperty("display");
    delete element.dataset.mergeguardHidden;
  }
  hiddenControls.clear();
}

function hideMergeControls() {
  for (const element of document.querySelectorAll<HTMLElement>(
    MERGE_SELECTOR,
  )) {
    if (hiddenControls.has(element)) continue;
    hiddenControls.set(element, {
      element,
      hidden: element.hidden,
      display: element.style.getPropertyValue("display"),
      priority: element.style.getPropertyPriority("display"),
    });
    element.dataset.mergeguardHidden = "true";
    element.hidden = true;
    element.style.setProperty("display", "none", "important");
  }
  for (const element of [...hiddenControls.keys()]) {
    if (!element.isConnected) hiddenControls.delete(element);
  }
}

function ensurePanel() {
  if (panelHost?.isConnected && panelHost.shadowRoot)
    return panelHost.shadowRoot;
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; color-scheme: dark; font: 14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    .panel { position: fixed; z-index: 2147483646; right: 18px; bottom: 18px; width: min(360px, calc(100vw - 36px)); box-sizing: border-box; padding: 16px; border: 1px solid #474950; border-radius: 14px; background: #17181d; color: #f6f6f7; box-shadow: 0 16px 48px #0009; }
    .heading { display: flex; justify-content: space-between; gap: 12px; align-items: center; margin-bottom: 8px; }
    .brand { color: #ffad86; font-weight: 700; letter-spacing: -.02em; }
    .close { border: 0; color: #bdbec8; background: transparent; cursor: pointer; font-size: 20px; line-height: 1; }
    .message { margin: 0; color: #d2d2da; overflow-wrap: anywhere; }
    .details { margin: 9px 0 0; color: #a4a4af; font-size: 12px; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    button, a.action { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; padding: 0 12px; border: 1px solid #555660; border-radius: 8px; background: #25262d; color: white; font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; }
    button.primary { background: #f6f6f7; color: #111216; border-color: #f6f6f7; }
    button:disabled { opacity: .6; cursor: progress; }
    .status { color: #9fdfb6; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }
  `;
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", "MergeGuard pull request status");
  shadow.append(style, panel);
  document.documentElement.append(host);
  panelHost = host;
  return shadow;
}

function render(input: {
  message: string;
  detail?: string;
  action?: {
    label: string;
    run: () => void;
    primary?: boolean;
    disabled?: boolean;
  };
  dashboard?: boolean;
  retry?: boolean;
}) {
  const shadow = ensurePanel();
  const panel = shadow.querySelector<HTMLElement>(".panel")!;
  panel.replaceChildren();
  const heading = document.createElement("div");
  heading.className = "heading";
  const brand = document.createElement("span");
  brand.className = "brand";
  brand.textContent = "MergeGuard";
  const status = document.createElement("span");
  status.className = "status";
  status.textContent = busy ? "Working" : "PR status";
  const close = document.createElement("button");
  close.className = "close";
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close MergeGuard status");
  close.addEventListener(
    "click",
    () => {
      panelHost?.remove();
      panelHost = null;
      latestContext = null;
    },
    { once: true },
  );
  heading.append(brand, status, close);
  const message = document.createElement("p");
  message.className = "message";
  message.textContent = input.message;
  panel.append(heading, message);
  if (input.detail) {
    const detail = document.createElement("p");
    detail.className = "details";
    detail.textContent = input.detail;
    panel.append(detail);
  }
  const actions = document.createElement("div");
  actions.className = "actions";
  if (input.action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = input.action.primary ? "primary" : "";
    button.textContent = input.action.label;
    button.disabled = Boolean(input.action.disabled || busy);
    button.addEventListener("click", input.action.run);
    actions.append(button);
  }
  if (input.retry) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Retry";
    retry.addEventListener("click", () => {
      if (activePage) void loadContext(activePage);
    });
    actions.append(retry);
  }
  if (input.dashboard) {
    const dashboard = document.createElement("a");
    dashboard.className = "action";
    dashboard.href = __MG_DASHBOARD_URL__ + "/dashboard";
    dashboard.target = "_blank";
    dashboard.rel = "noopener noreferrer";
    dashboard.textContent = "Open MergeGuard";
    actions.append(dashboard);
  }
  if (actions.childElementCount) panel.append(actions);
}

function request<T>(message: unknown): Promise<ExtensionResponse<T>> {
  return chrome.runtime.sendMessage<ExtensionResponse<T>>(message);
}

function isOpen(context: PullRequestContext) {
  return context.pullRequest?.state === "open" && !context.pullRequest.merged;
}

async function runMerge(context: PullRequestContext) {
  if (!activePage || !context.repository || !context.canMerge || busy) return;
  busy = true;
  render({
    message: "Submitting merge request to MergeGuard…",
    detail: "GitHub and repository policies are checked by the backend.",
  });
  const response = await request<MergeResponse>({
    type: "merge",
    repositoryId: context.repository.id,
    number: activePage.number,
  }).catch((): ExtensionResponse<MergeResponse> => ({
    ok: false,
    error: "network",
  }));
  busy = false;
  if (!response.ok) {
    if (response.error === "expired") {
      render({
        message:
          "Your MergeGuard extension session expired. Generate a new setup code from the dashboard and reconnect.",
        dashboard: true,
      });
      return;
    }
    render({
      message:
        response.error === "network"
          ? "MergeGuard could not be reached."
          : "The merge request was not accepted.",
      detail:
        response.message?.replaceAll("_", " ") ??
        "Check the repository policy and try again.",
      retry: true,
      dashboard: true,
    });
    return;
  }
  render({
    message: `Merged into ${response.value.merge.targetBranch}.`,
    detail: `Commit ${response.value.merge.sha.slice(0, 12)} · audit entry recorded.`,
  });
  latestContext = null;
  if (activePage) void loadContext(activePage);
}

async function loadContext(page: GitHubPullRequestPage) {
  const version = ++refreshVersion;
  activePage = page;
  latestContext = null;
  restoreMergeControls();
  render({ message: "Checking repository and pull request status…" });
  const response = await request<PullRequestContext>({
    type: "context",
    page,
  }).catch((): ExtensionResponse<PullRequestContext> => ({
    ok: false,
    error: "network",
  }));
  if (version !== refreshVersion || !activePage) return;
  if (!response.ok) {
    if (response.error === "expired" || response.error === "not_connected") {
      render({
        message:
          response.error === "expired"
            ? "Connect or refresh your MergeGuard extension session to view repository permissions."
            : "Connect the extension to see your MergeGuard status.",
        dashboard: true,
      });
    } else {
      render({
        message:
          response.error === "network"
            ? "Could not reach MergeGuard."
            : "Could not check this pull request.",
        detail:
          "The GitHub controls are unchanged until MergeGuard can confirm the repository policy.",
        retry: true,
        dashboard: true,
      });
    }
    return;
  }
  const context = response.value;
  latestContext = context;
  const open = isOpen(context);
  const hideControls = shouldHideGitHubMergeControls({
    managed: context.managed,
    protectedTarget: Boolean(context.protectedTarget),
    open,
  });
  if (hideControls) hideMergeControls();
  if (!context.connected) {
    render({
      message: "This repository is not connected to MergeGuard.",
      detail:
        "A repository owner can connect it from the organization dashboard.",
      dashboard: true,
    });
  } else if (!context.managed) {
    render({
      message: "MergeGuard management is disabled for this repository.",
      detail: "Repository owners can enable it in repository settings.",
      dashboard: true,
    });
  } else if (!context.pullRequest) {
    render({
      message: "GitHub did not return this pull request’s current status.",
      retry: true,
    });
  } else if (!open) {
    render({
      message: context.pullRequest.merged
        ? "This pull request has already been merged."
        : "This pull request is closed.",
    });
  } else if (!context.protectedTarget) {
    render({
      message: `Target branch ${context.pullRequest.targetBranch} is not protected by MergeGuard.`,
      detail: "MergeGuard cannot authorize merges to this branch.",
      dashboard: true,
    });
  } else if (!context.canMerge) {
    render({
      message:
        "You do not have MERGE permission for this protected pull request.",
      detail: `Your repository permission is ${context.permission ?? "none"}. The direct GitHub merge controls are hidden while MergeGuard manages this branch.`,
      dashboard: true,
    });
  } else {
    const policy = context.policy;
    render({
      message: `You can request a MergeGuard merge into ${context.pullRequest.targetBranch}.`,
      detail: policy
        ? `${policy.requiredApprovals} approval(s) required${policy.requiredChecks.length ? ` · checks: ${policy.requiredChecks.join(", ")}` : ""}. GitHub validates current policy before merging.`
        : "Merge authorization is checked again by the backend.",
      action: {
        label: busy ? "Merging…" : "Merge with MergeGuard",
        run: () => {
          if (latestContext) void runMerge(latestContext);
        },
        primary: true,
      },
      dashboard: true,
    });
  }
}

function inspectPath() {
  if (location.hostname !== "github.com") return;
  if (location.pathname === lastPath) {
    if (
      latestContext &&
      shouldHideGitHubMergeControls({
        managed: latestContext.managed,
        protectedTarget: Boolean(latestContext.protectedTarget),
        open: isOpen(latestContext),
      })
    )
      hideMergeControls();
    if (latestContext && !panelHost?.isConnected && activePage)
      void loadContext(activePage);
    return;
  }
  lastPath = location.pathname;
  const page = parseGitHubPullRequestPage(location.pathname);
  if (!page) {
    activePage = null;
    latestContext = null;
    refreshVersion++;
    restoreMergeControls();
    panelHost?.remove();
    panelHost = null;
    return;
  }
  void loadContext(page);
}

inspectPath();
new MutationObserver(inspectPath).observe(document.documentElement, {
  childList: true,
  subtree: true,
});
window.addEventListener("turbo:load", inspectPath);
window.addEventListener("pjax:end", inspectPath);
window.addEventListener("popstate", inspectPath);
