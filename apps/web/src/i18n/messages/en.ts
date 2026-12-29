import type { Messages } from ".";

/**
 * English interface messages: the same meaning as `vi.ts`, written for English readers with the English column of
 * the standard terminology (product-language-guidelines §2) and the English style (localization §9b). Typed
 * `Messages`, so a missing key or parameter fails the build.
 */

const ALL = "All";
const IN_REVIEW = "In review";
const CHANGES_REQUESTED = "Changes requested";
const PUBLISHED = "Published";
const UNPUBLISHED = "Unpublished";
const DECLINED = "Declined";
const NOT_PROCESSED = "Not processed";
const PROCESSING = "Processing";
const PROCESSING_FAILED = "Processing failed";
const CHANGED_AT_SOURCE = "Changed at source";
const REVERIFY = "Re-verification due";

const REVIEW_DESC = "A reviewer checks it before it’s published.";
const CHANGES_DESC = "A reviewer asked for changes before it can be published.";
const DECLINED_DESC = "A reviewer declined it. It won’t be published.";
const UNPUBLISHED_DESC = "Hidden from readers, search and answers. Editors can publish it again.";

export const en: Messages = {
  common: {
    all: ALL,
    loading: "Loading",
    range: ({ from, to, total }) => `${from}–${to} of ${total}`,
    noResults: "0 results",
  },

  meta: {
    description: "BoMesh — the context-aware AI workspace for your organization’s knowledge.",
  },

  time: {
    justNow: "Just now",
    yesterday: "Yesterday",
    justNowInline: "just now",
    yesterdayInline: "yesterday",
    minutesAgo: (n) => `${n} min ago`,
    hoursAgo: (n) => (n === "1" ? "1 hour ago" : `${n} hours ago`),
    daysAgo: (n) => `${n} days ago`,
    inMinutes: (n) => `in ${n} min`,
    inHours: (n) => (n === "1" ? "in 1 hour" : `in ${n} hours`),
    inDays: (n) => (n === "1" ? "in 1 day" : `in ${n} days`),
    seconds: (s) => `${s} s`,
    minutesSeconds: (m, s) => `${m} min ${s} s`,
    hoursMinutes: (h, m) => `${h} h ${m} min`,
  },

  language: {
    label: "Language",
    switchTo: ({ name }) => `Switch to ${name}`,
  },

  nav: {
    knowledge: "Knowledge",
    browse: "Browse",
    saved: "Saved",
    myFiles: "My files",
    knowledgeMap: "Knowledge map",
    newChat: "New chat",
    samples: "Samples",
    conversation: "Conversation",
    projects: "Projects",
    project: "Project",
    spaces: "Spaces",
    space: "Space",
    myContributions: "My contributions",
    work: "Work",
    requests: "Requests",
    newRequest: "New request",
    request: "Request",
    inbox: "Inbox",
    search: "Search",
    document: "Document",
    overview: "Overview",
    studio: "Knowledge Studio",
    documents: "Documents",
    collections: "Collections",
    collection: "Collection",
    taxonomy: "Classification",
    sources: "Sources",
    people: "People",
    members: "Members",
    groups: "Groups",
    roles: "Roles",
    accessRequests: "Access requests",
    assistant: "Assistant",
    activity: "Activity",
    changes: "Changes",
    signIns: "Sign-ins",
    settings: "Settings",
    general: "General",
    workspaceSetup: "Workspace setup",
    signIn: "Sign in",
    createAccount: "Create account",
    resetPassword: "Reset password",
    chooseWorkspace: "Choose a workspace",
    sharedLink: "Shared link",
    workspaceLink: "Workspace link",
    notFound: "Not found",
    platformConsole: "Platform console",
    workspaces: "Workspaces",
    users: "Users",
    connectors: "Connectors",
    indexing: "Indexing",
    byWorkspace: "By workspace",
    jobs: "Jobs",
    indexingJobs: "Indexing jobs",
    policies: "Policies",
    indexingPolicies: "Indexing policies",
    aiUsage: "AI usage",
    auditLog: "Audit log",
    systemHealth: "System health",
    backTo: ({ name }) => `Back to ${name}`,
    unread: ({ count }) => `${count} unread`,
    group: {
      workspace: "Workspace",
      yourWork: "Your work",
      manage: "Manage",
      recent: "Recent",
      console: "Console",
    },
    sidebar: {
      label: "Main navigation",
      pages: "Pages",
      search: "Search anything…",
      searchLabel: "Search anything (⌘K)",
      searchTip: "Search (⌘K)",
      close: "Close sidebar",
      expand: "Expand sidebar",
      collapse: "Collapse sidebar",
      needsFixing: "Something needs fixing",
      needsYou: "Something needs you",
      needAttention: ({ count }) => (count === 1 ? "1 item needs attention" : `${count} items need attention`),
      sourceChanged: ({ name }) => `“${name}” changed`,
      someSourceChanged: "A source changed",
      sourcesChanged: ({ count }) => `${count} sources changed`,
      answering: "Answering",
      pinned: "Pinned",
      showMore: "Show more",
      signIn: "Sign in",
      signInHint: "To ask AI and open documents",
    },
    topbar: {
      openSidebar: "Open sidebar",
      breadcrumb: "Breadcrumb",
      search: "Search anything",
    },
  },

  state: {
    publication: {
      review: { label: IN_REVIEW, desc: REVIEW_DESC },
      changes: { label: CHANGES_REQUESTED, desc: CHANGES_DESC },
      published: { label: PUBLISHED, desc: "Anyone who can read its collection can open it." },
      unpublished: { label: UNPUBLISHED, desc: UNPUBLISHED_DESC },
      rejected: { label: DECLINED, desc: DECLINED_DESC },
    },
    processing: {
      pending: { label: NOT_PROCESSED, desc: "The assistant hasn’t read or classified it yet. Search and the assistant can’t use it yet." },
      processing: { label: PROCESSING, desc: "The assistant is reading, classifying and assessing it; a published document is indexed right away." },
      analyzed: { label: "Analyzed, not indexed", desc: "Read, classified and checked for value. It’s indexed once it’s published." },
      held: { label: "Awaiting confirmation", desc: "Published, but the assistant flagged it. It’s indexed once a reviewer confirms it should be published." },
      ready: { label: "Processed", desc: "Read, classified and indexed: search and the assistant can use it while it’s published." },
      failed: { label: PROCESSING_FAILED, desc: "The file couldn’t be read or prepared for search. Process it again in Processing." },
      outdated: { label: CHANGED_AT_SOURCE, desc: "The original changed after it was last processed. Answers use the previous version until it’s processed again." },
      unsupported: { label: "Not supported", desc: "Images and archives can’t be processed. Readers can still download them." },
    },
    verification: {
      verified: { label: "Verified", desc: "The owner confirmed it’s accurate and current." },
      review: { label: REVERIFY, desc: "It may be out of date. Check with the owner before you rely on it." },
      unverified: { label: "Not verified", desc: "No owner has confirmed it yet." },
      personal: { label: "Personal file", desc: "Only you can see it." },
    },
    lifecycle: {
      analyzing: { label: PROCESSING, desc: "The assistant is reading the file and suggesting concepts and a collection." },
      review: { label: IN_REVIEW, desc: REVIEW_DESC },
      changes: { label: CHANGES_REQUESTED, desc: CHANGES_DESC },
      rejected: { label: DECLINED, desc: DECLINED_DESC },
      withdrawn: { label: "Withdrawn", desc: "You withdrew it. Reviewers no longer see it." },
      queued: {
        label: NOT_PROCESSED,
        desc: "Published but not processed: readers can open it from its collection; search and the assistant can use it once it’s processed.",
      },
      publishing: { label: PROCESSING, desc: "The assistant is reading and classifying it. It’ll be searchable in a few minutes." },
      published: { label: PUBLISHED, desc: "Searchable, and the assistant can use it." },
      held: { label: "Awaiting confirmation", desc: "Published, but the assistant flagged it. It isn’t indexed until a reviewer confirms it should be published." },
      update: { label: CHANGED_AT_SOURCE, desc: "The original changed. Answers use the previous version until it’s processed again." },
      failed: { label: PROCESSING_FAILED, desc: "The file couldn’t be read or prepared for search. The fix is in Documents → Issues." },
      merged: { label: "Published as a new version", desc: "It replaced the earlier version of the document." },
      stored: { label: "Uploaded, not searchable", desc: "This file type can’t be searched. Readers can still download it." },
      unpublished: { label: UNPUBLISHED, desc: UNPUBLISHED_DESC },
      archived: { label: "Archived", desc: "Hidden from Browse, search and answers." },
    },
  },

  studio: {
    documentViews: {
      label: "Document views",
      all: ALL,
      processing: PROCESSING,
      review: IN_REVIEW,
    },
    quality: {
      label: "Quality",
      reverify: REVERIFY,
      details: "Missing details",
      duplicates: "Possible duplicates",
    },
    taxonomyViews: {
      label: "Schemes",
      suggestions: "Suggestions",
    },
    sourceViews: {
      label: "Source views",
      sources: "Sources",
      history: "Sync history",
      accounts: "Connected accounts",
    },
  },

  knowledge: {
    browse: {
      facets: {
        type: "Format",
        space: "Space",
        owner: "Owner",
        src: "Source",
        kb: "Collection",
        trust: "Verification",
        upd: "Updated",
        lang: "Language",
      },
      updated: {
        "7d": "Past week",
        "30d": "Past month",
        "365d": "Past year",
      },
    },
    contributionGroups: {
      all: ALL,
      changes: "Needs your action",
      review: IN_REVIEW,
      published: PUBLISHED,
      rejected: DECLINED,
    },
  },

  auth: {
    signIn: "Sign in",
    gate: {
      title: "Sign in to continue",
      doc: ({ title }) => `Sign in to open “${title}”.`,
      ask: "Sign in to ask the assistant.",
      search: ({ workspace }) => `Sign in to search ${workspace}.`,
      contribute: "Sign in to contribute a document.",
      project: "Sign in to create a project.",
      request: "Sign in to make a request.",
      file: "Sign in to use your own file.",
      sample: "Sign in to make your own copy.",
      other: "Sign in to continue.",
      link: "Sign in to open this link.",
      youWillJoin: ({ workspace }) => `You’ll join ${workspace}.`,
      joinTitle: ({ workspace }) => `Join ${workspace} to continue`,
      joinDescription: "It’s a public workspace: you become a member and can leave any time.",
      join: "Join and continue",
      joined: ({ workspace }) => `You joined ${workspace}`,
      newHere: "New to BoMesh?",
      createAccount: "Create account",
      passwordChanged: "Password changed",
      passwordChangedDescription: "You’re signed out on every device. Sign in with your new password.",
    },
    signUpLead: {
      join: ({ workspace }) => `Create an account to continue. You’ll join ${workspace}.`,
      link: "Create an account to open the link you were sent.",
      plain: "Invited by an admin? Use the email the invite went to.",
    },
    welcome: {
      title: "Welcome to BoMesh",
      description: "Sign in to open your workspace.",
    },
    signedOut: "Signed out",
  },
};
