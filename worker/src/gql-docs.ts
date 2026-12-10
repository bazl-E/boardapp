/**
 * Every static GraphQL document the Worker sends to GitHub, in one place, so
 * `test/graphql-schema.test.ts` can validate them all against GitHub's public schema
 * (`test/fixtures/github-schema.graphql`). Dynamic documents (aliased batches) are
 * assembled by the helpers in `gql.ts`; the test builds samples of each.
 *
 * Every operation is named: the test mock matches on the name.
 */

/* ---------------- fragments ---------------- */

export const FIELDS_F = `
fields(first: 50) { nodes { __typename
  ... on ProjectV2FieldCommon { id name dataType }
  ... on ProjectV2SingleSelectField { options { id name color description } }
  ... on ProjectV2IterationField { configuration { duration startDay
    iterations { id title startDate duration }
    completedIterations { id title startDate duration } } } } }`;

export const PROJECT_F = `
fragment ProjectF on ProjectV2 {
  id number title url readme viewerCanUpdate
  owner { __typename ... on User { id login } ... on Organization { id login } }
  ${FIELDS_F}
  repositories(first: 20) { nodes { id name nameWithOwner isPrivate viewerPermission owner { login } } }
}`;

export const ISSUE_F = `
fragment IssueF on Issue {
  id number title state stateReason updatedAt createdAt closedAt
  author { login avatarUrl }
  repository { id name nameWithOwner }
  issueType { name }
  assignees(first: 10) { nodes { id login name avatarUrl } }
  labels(first: 30) { nodes { name color description } }
  milestone { title }
  parent { id }
  subIssuesSummary { total completed }
}`;

export const VALUES_F = `
fragment ValuesF on ProjectV2Item {
  id isArchived
  fieldValues(first: 50) { nodes { __typename
    ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2FieldCommon { id } } }
    ... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2FieldCommon { id } } }
    ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { id } } }
    ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { id } } }
    ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { id dataType } } } } }
}`;

/** Issue with its Project items (to find this space's item id and values). */
export const ISSUE_WITH_ITEMS = `... on Issue { ...IssueF projectItems(first: 20) { nodes { project { id } ...ValuesF } } }`;

export const FIELD_PAYLOAD = `projectV2Field { __typename
  ... on ProjectV2FieldCommon { id name dataType }
  ... on ProjectV2SingleSelectField { options { id name color description } }
  ... on ProjectV2IterationField { configuration { duration startDay iterations { id title startDate duration } completedIterations { id title startDate duration } } } }`;

export const REF_F = `fragment RefF on Issue { id number title state repository { id nameWithOwner } issueType { name } }`;

export const COMMENT_F = `fragment CommentF on IssueComment {
  id body bodyHTML createdAt updatedAt viewerCanUpdate viewerCanDelete
  author { login avatarUrl }
  reactionGroups { content viewerHasReacted reactors { totalCount } }
}`;

export const SEARCH_VALUES_F = `fragment SearchValuesF on ProjectV2Item {
  id project { id }
  fieldValues(first: 50) { nodes { __typename
    ... on ProjectV2ItemFieldSingleSelectValue { optionId name field { ... on ProjectV2FieldCommon { id name } } }
    ... on ProjectV2ItemFieldIterationValue { iterationId title field { ... on ProjectV2FieldCommon { id name } } }
    ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { id name } } }
    ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { id name } } } } }
}`;

/* ---------------- operations ---------------- */

export const DOCS = {
	/* space loading and config (space.ts) */
	Space: `query Space($pid: ID!, $iids: [ID!]!) {
  project: node(id: $pid) { ... on ProjectV2 { ...ProjectF } }
  issues: nodes(ids: $iids) { ${ISSUE_WITH_ITEMS} }
}
${PROJECT_F}${ISSUE_F}${VALUES_F}`,
	Issue: `query Issue($id: ID!) { node(id: $id) { ${ISSUE_WITH_ITEMS} } }
${ISSUE_F}${VALUES_F}`,
	/** Fresh README read right before and after a config write (REV-07). */
	ProjectReadme: `query ProjectReadme($pid: ID!) { node(id: $pid) { ... on ProjectV2 { id readme } } }`,
	/** The space name is also the GitHub Project's title (the space list reads titles, not every README). */
	RenameProject: `mutation RenameProject($pid: ID!, $title: String!) { updateProjectV2(input: { projectId: $pid, title: $title }) { projectV2 { id title } } }`,
	UpdateReadme: `mutation UpdateReadme($pid: ID!, $readme: String!) { updateProjectV2(input: { projectId: $pid, readme: $readme }) { projectV2 { id } } }`,

	/* spaces (handlers/spaces.ts) */
	Owner: `query Owner($login: String!, $rids: [ID!]!) {
  owner: repositoryOwner(login: $login) { __typename id login }
  repos: nodes(ids: $rids) { ... on Repository { id name nameWithOwner isPrivate viewerPermission owner { login } } }
}`,
	CreateProject: `mutation CreateProject($owner: ID!, $title: String!) { createProjectV2(input: { ownerId: $owner, title: $title }) { projectV2 { id number url } } }`,
	ProjectRead: `query ProjectRead($pid: ID!) { node(id: $pid) { ... on ProjectV2 { ...ProjectF } } }\n${PROJECT_F}`,
	LinkRepo: `mutation LinkRepo($pid: ID!, $rid: ID!) { linkProjectV2ToRepository(input: { projectId: $pid, repositoryId: $rid }) { repository { id } } }`,
	UnlinkRepo: `mutation UnlinkRepo($pid: ID!, $rid: ID!) { unlinkProjectV2FromRepository(input: { projectId: $pid, repositoryId: $rid }) { repository { id } } }`,
	UpdateField: `mutation UpdateField($input: UpdateProjectV2FieldInput!) { updateProjectV2Field(input: $input) { ${FIELD_PAYLOAD} } }`,
	CreateField: `mutation CreateField($input: CreateProjectV2FieldInput!) { createProjectV2Field(input: $input) { ${FIELD_PAYLOAD} } }`,
	/** WAS and CHANGED in search: status, assignee and label history of the hits (one call per page of hits). */
	SearchHistory: `query SearchHistory($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue { id timelineItems(last: 100, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT, LABELED_EVENT, UNLABELED_EVENT, PROJECT_V2_ITEM_STATUS_CHANGED_EVENT]) { nodes { __typename
    ... on AssignedEvent { createdAt actor { login } assignee { ... on User { login } } }
    ... on UnassignedEvent { createdAt actor { login } assignee { ... on User { login } } }
    ... on LabeledEvent { createdAt actor { login } label { name } }
    ... on UnlabeledEvent { createdAt actor { login } label { name } }
    ... on ProjectV2ItemStatusChangedEvent { createdAt actor { login } previousStatus status } } } } } }`,
	/** Search: links (blocked by, blocking) and +1 votes of a page of hits, only when the query uses `linked` or `votes`. */
	SearchLinks: `query SearchLinks($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue { id
  reactionGroups { content reactors { totalCount } }
  blockedBy(first: 50) { nodes { ...RefF } }
  blocking(first: 50) { nodes { ...RefF } } } } }
${REF_F}`,
	/** Reports (handlers/reports.ts): the Project's issue ids, 100 per page, nothing else. */
	ReportItemIds: `query ReportItemIds($pid: ID!, $after: String) { node(id: $pid) { ... on ProjectV2 { items(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { isArchived content { __typename ... on Issue { id } } } } } } }`,
	/** Reports: status, close, reopen and assignment timeline of up to 50 issues. */
	ReportHistory: `query ReportHistory($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue { id createdAt closedAt
  timelineItems(first: 100, itemTypes: [PROJECT_V2_ITEM_STATUS_CHANGED_EVENT, CLOSED_EVENT, REOPENED_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT]) { totalCount nodes { __typename
    ... on ProjectV2ItemStatusChangedEvent { createdAt previousStatus status project { id } }
    ... on ClosedEvent { createdAt }
    ... on ReopenedEvent { createdAt }
    ... on AssignedEvent { createdAt assignee { ... on User { login } } }
    ... on UnassignedEvent { createdAt assignee { ... on User { login } } } } } } } }`,
	/** PR automation in poll mode (automation.ts): states of the PRs that close each issue. */
	LinkedPrStates: `query LinkedPrStates($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue { id closedByPullRequestsReferences(first: 5, includeClosedPrs: true) { nodes { number state merged isDraft } } } } }`,
	DeleteField: `mutation DeleteField($input: DeleteProjectV2FieldInput!) { deleteProjectV2Field(input: $input) { projectV2Field { ... on ProjectV2FieldCommon { id } } } }`,
	Projects: `query Projects($ids: [ID!]!) { nodes(ids: $ids) { ... on ProjectV2 { id title url } } }`,
	IssueTypes: `query IssueTypes($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { viewerPermission owner { __typename id login } issueTypes(first: 25) { nodes { id name color description isEnabled } } } }`,
	CreateIssueType: `mutation CreateIssueType($input: CreateIssueTypeInput!) { createIssueType(input: $input) { issueType { id name color description isEnabled } } }`,
	/** Organization work types (Fields page): every type, enabled or not, and whether the viewer administers the org. */
	OrgIssueTypes: `query OrgIssueTypes($login: String!) { organization(login: $login) { id login viewerCanAdminister issueTypes(first: 50) { nodes { id name color description isEnabled } } } }`,
	UpdateIssueType: `mutation UpdateIssueType($input: UpdateIssueTypeInput!) { updateIssueType(input: $input) { issueType { id name color description isEnabled } } }`,
	Members: `query Members($owner: String!, $name: String!, $q: String) { repository(owner: $owner, name: $name) { assignableUsers(first: 100, query: $q) { nodes { id login name avatarUrl } } mentionableUsers(first: 50, query: $q) { nodes { id login name avatarUrl } } } }`,
	IssueIdByNumber: `query IssueIdByNumber($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { id } } }`,
	IssuesByIds: `query IssuesByIds($iids: [ID!]!) { nodes(ids: $iids) { ${ISSUE_WITH_ITEMS} } }
${ISSUE_F}${VALUES_F}`,
	ReposById: `query ReposById($ids: [ID!]!) { nodes(ids: $ids) { ... on Repository { id name nameWithOwner isPrivate viewerPermission owner { login } } } }`,

	/* sprints (handlers/sprints.ts) */
	UpdateIterations: `mutation UpdateIterations($input: UpdateProjectV2FieldInput!) { updateProjectV2Field(input: $input) { projectV2Field { __typename
  ... on ProjectV2FieldCommon { id name dataType }
  ... on ProjectV2IterationField { configuration { duration startDay iterations { id title startDate duration } completedIterations { id title startDate duration } } } } } }`,

	/* items (handlers/items.ts, items-scan.ts) */
	Items: `query Items($pid: ID!, $after: String) {
  node(id: $pid) { ... on ProjectV2 { items(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ...ValuesF content { __typename ... on Issue { ...IssueF } } } } } }
}
${ISSUE_F}${VALUES_F}`,
	/** Archived items only: `items` leaves them out unless archivedStates asks for them (GitHub's default is NOT_ARCHIVED). */
	ArchivedItems: `query ArchivedItems($pid: ID!, $after: String) {
  node(id: $pid) { ... on ProjectV2 { items(first: 100, after: $after, archivedStates: [ARCHIVED]) {
    pageInfo { hasNextPage endCursor }
    nodes { ...ValuesF content { __typename ... on Issue { ...IssueF } } } } } }
}
${ISSUE_F}${VALUES_F}`,
	/** Search with openSprints(), futureSprints() or closedSprints(): the hits' Projects (sprint field and README config) for sprint states. */
	SearchSprints: `query SearchSprints($ids: [ID!]!) { nodes(ids: $ids) { ... on ProjectV2 { ...ProjectF } } }\n${PROJECT_F}`,
	AddToProject: `mutation AddToProject($pid: ID!, $cid: ID!) { addProjectV2ItemById(input: { projectId: $pid, contentId: $cid }) { item { id } } }`,
	RemoveFromProject: `mutation RemoveFromProject($pid: ID!, $item: ID!) { deleteProjectV2Item(input: { projectId: $pid, itemId: $item }) { deletedItemId } }`,
	ItemDetail: `query ItemDetail($id: ID!) { node(id: $id) { ... on Issue {
  body bodyHTML createdAt url viewerCanUpdate
  author { login avatarUrl }
  parent { ...RefF }
  subIssues(first: 100) { nodes { ...RefF } }
  blockedBy(first: 50) { nodes { ...RefF } }
  blocking(first: 50) { nodes { ...RefF } }
  timelineItems(first: 100, itemTypes: [CROSS_REFERENCED_EVENT, PROJECT_V2_ITEM_STATUS_CHANGED_EVENT]) { nodes { __typename
    ... on CrossReferencedEvent { source { __typename ... on Issue { ...RefF } } }
    ... on ProjectV2ItemStatusChangedEvent { createdAt actor { login avatarUrl } previousStatus status project { id } } } }
  events: timelineItems(last: 100, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT, LABELED_EVENT, UNLABELED_EVENT, RENAMED_TITLE_EVENT, MILESTONED_EVENT, DEMILESTONED_EVENT, CLOSED_EVENT, REOPENED_EVENT, PARENT_ISSUE_ADDED_EVENT, PARENT_ISSUE_REMOVED_EVENT]) { nodes { __typename
    ... on AssignedEvent { createdAt actor { login avatarUrl } assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } } }
    ... on UnassignedEvent { createdAt actor { login avatarUrl } assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } } }
    ... on LabeledEvent { createdAt actor { login avatarUrl } label { name } }
    ... on UnlabeledEvent { createdAt actor { login avatarUrl } label { name } }
    ... on RenamedTitleEvent { createdAt actor { login avatarUrl } previousTitle currentTitle }
    ... on MilestonedEvent { createdAt actor { login avatarUrl } milestoneTitle }
    ... on DemilestonedEvent { createdAt actor { login avatarUrl } milestoneTitle }
    ... on ClosedEvent { createdAt actor { login avatarUrl } stateReason }
    ... on ReopenedEvent { createdAt actor { login avatarUrl } }
    ... on ParentIssueAddedEvent { createdAt actor { login avatarUrl } parent { ...RefF } }
    ... on ParentIssueRemovedEvent { createdAt actor { login avatarUrl } parent { ...RefF } } } }
} } }
${REF_F}`,
	/** Fallback when the newer fields (dependencies, status-change events) are refused. */
	ItemDetailMin: `query ItemDetailMin($id: ID!) { node(id: $id) { ... on Issue {
  body bodyHTML createdAt url viewerCanUpdate
  author { login avatarUrl }
  parent { ...RefF }
  subIssues(first: 100) { nodes { ...RefF } }
  timelineItems(first: 100, itemTypes: [CROSS_REFERENCED_EVENT]) { nodes { __typename
    ... on CrossReferencedEvent { source { __typename ... on Issue { ...RefF } } } } }
} } }
${REF_F}`,
	/** Bulk merge (items-merge.ts): the kept and merged items' bodies, parents, sub-issues, dependencies and mentions, in one read. */
	MergeRead: `query MergeRead($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue {
  id body url parent { id }
  subIssues(first: 100) { nodes { ...RefF } }
  blockedBy(first: 50) { nodes { ...RefF } }
  blocking(first: 50) { nodes { ...RefF } }
  timelineItems(first: 100, itemTypes: [CROSS_REFERENCED_EVENT]) { nodes { __typename
    ... on CrossReferencedEvent { source { __typename ... on Issue { ...RefF } } } } }
} } }
${REF_F}`,
	/** Bulk merge: bodies of the other side of moved clones / causes links. */
	MergeBodies: `query MergeBodies($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue { id body } } }`,
	AddRelatesTo: `mutation AddRelatesTo($id: ID!, $other: ID!) { addRelatesTo(input: { issueId: $id, relatedIssueId: $other }) { clientMutationId } }`,
	/** State after a failed combined close/reopen + field write (items.ts, REV-18). */
	IssueState: `query IssueState($id: ID!) { node(id: $id) { ... on Issue { id state } } }`,
	IssueStates: `query IssueStates($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue { id state } } }`,
	IssueUrl: `query IssueUrl($id: ID!) { node(id: $id) { ... on Issue { url } } }`,
	Relates: `mutation Relates($id: ID!, $body: String!) { addComment(input: { subjectId: $id, body: $body }) { clientMutationId } }`,
	Comments: `query Comments($id: ID!, $after: String) { node(id: $id) { ... on Issue { comments(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { ...CommentF } } } } }\n${COMMENT_F}`,
	AddComment: `mutation AddComment($id: ID!, $body: String!) { addComment(input: { subjectId: $id, body: $body }) { commentEdge { node { ...CommentF } } } }\n${COMMENT_F}`,
	EditComment: `mutation EditComment($id: ID!, $body: String!) { updateIssueComment(input: { id: $id, body: $body }) { issueComment { ...CommentF } } }\n${COMMENT_F}`,
	DeleteComment: `mutation DeleteComment($id: ID!) { deleteIssueComment(input: { id: $id }) { clientMutationId } }`,
	React: `mutation React($id: ID!, $content: ReactionContent!) { addReaction(input: { subjectId: $id, content: $content }) { clientMutationId } }`,
	Unreact: `mutation Unreact($id: ID!, $content: ReactionContent!) { removeReaction(input: { subjectId: $id, content: $content }) { clientMutationId } }`,
	DeleteIssue: `mutation DeleteIssue($id: ID!) { deleteIssue(input: { issueId: $id }) { clientMutationId } }`,
	/** Development panel: closing PRs, PRs connected or cross-referenced in the timeline, linked branches. */
	Development: `query Development($id: ID!) { node(id: $id) { ... on Issue {
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { ...DevPR } }
  linkedBranches(first: 20) { nodes { ref { name repository { nameWithOwner url } } } }
  timelineItems(first: 100, itemTypes: [CONNECTED_EVENT, CROSS_REFERENCED_EVENT]) { nodes { __typename
    ... on ConnectedEvent { source { __typename ... on PullRequest { ...DevPR } } }
    ... on CrossReferencedEvent { willCloseTarget source { __typename ... on PullRequest { ...DevPR } } } } }
} } }
fragment DevPR on PullRequest { id number title url state isDraft repository { nameWithOwner } }`,
	/** Deployments panel: deployments of the head commit of each linked (closing) pull request. */
	Deployments: `query Deployments($id: ID!) { node(id: $id) { ... on Issue {
  closedByPullRequestsReferences(first: 10, includeClosedPrs: true) { nodes { number url
    commits(last: 1) { nodes { commit { deployments(first: 10) { nodes { id environment state createdAt latestStatus { environmentUrl logUrl } } } } } } } }
} } }`,
	/** Votes: +1 reactions on the issue (handlers/items-social.ts). */
	ItemVotes: `query ItemVotes($id: ID!) { node(id: $id) { ... on Issue { id reactionGroups { content viewerHasReacted reactors { totalCount } } } } }`,
	/** Archive and restore a Project item (handlers/items-archive.ts). */
	ArchiveItem: `mutation ArchiveItem($pid: ID!, $item: ID!) { archiveProjectV2Item(input: { projectId: $pid, itemId: $item }) { item { id } } }`,
	UnarchiveItem: `mutation UnarchiveItem($pid: ID!, $item: ID!) { unarchiveProjectV2Item(input: { projectId: $pid, itemId: $item }) { item { id } } }`,
	/** Custom field values (handlers/items-custom.ts). */
	SetCustomValue: `mutation SetCustomValue($pid: ID!, $item: ID!, $field: ID!, $value: ProjectV2FieldValue!) {
  updateProjectV2ItemFieldValue(input: { projectId: $pid, itemId: $item, fieldId: $field, value: $value }) { clientMutationId } }`,
	ClearCustomValue: `mutation ClearCustomValue($pid: ID!, $item: ID!, $field: ID!) {
  clearProjectV2ItemFieldValue(input: { projectId: $pid, itemId: $item, fieldId: $field }) { clientMutationId } }`,
	/** Work log (handlers/worklog.ts): an issue's comments with only what the entries need, 100 per page. */
	WorklogComments: `query WorklogComments($id: ID!, $after: String) { node(id: $id) { ... on Issue { id comments(first: 100, after: $after) {
  pageInfo { hasNextPage endCursor } nodes { id body createdAt updatedAt viewerCanUpdate viewerCanDelete author { login avatarUrl } } } } } }`,
	/** Time report: the newest 100 comments of up to 100 issues in one call (only issues with time logged are read). */
	WorklogReport: `query WorklogReport($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue { id comments(last: 100) { totalCount nodes { body createdAt author { login } } } } } }`,
	/** Create a branch from a work item: the issue's repository and its default branch head. */
	BranchBase: `query BranchBase($id: ID!) { node(id: $id) { ... on Issue { id repository { id nameWithOwner url defaultBranchRef { name target { oid } } } } } }`,
	CreateBranch: `mutation CreateBranch($issue: ID!, $oid: GitObjectID!, $name: String!, $repo: ID!) {
  createLinkedBranch(input: { issueId: $issue, oid: $oid, name: $name, repositoryId: $repo }) { linkedBranch { ref { name } } } }`,
	Transfer: `mutation Transfer($id: ID!, $repo: ID!) { transferIssue(input: { issueId: $id, repositoryId: $repo, createLabelsIfMissing: true }) { issue { id number } } }`,

	/* notifications (notify-hooks.ts): who to tell about an item */
	NotifyIssue: `query NotifyIssue($id: ID!) { node(id: $id) { ... on Issue { id number title author { login } assignees(first: 20) { nodes { login } } repository { id } } } }`,

	/** Changes poll (handlers/live.ts): the Project's last change and issues updated since a time. */
	Changes: `query Changes($pid: ID!, $q: String!) {
  project: node(id: $pid) { ... on ProjectV2 { id updatedAt } }
  search(query: $q, type: ISSUE, first: 100) { issueCount nodes { __typename ... on Issue { id updatedAt } } }
}`,

	/**
	 * github.com changes (github-notify.ts): facts and timeline events since a time of up to 20 changed issues, in one call.
	 * Comment bodies only feed @mention detection; they are never stored or shown in a notification.
	 */
	GithubTimeline: `query GithubTimeline($ids: [ID!]!, $since: DateTime!) { nodes(ids: $ids) { ... on Issue { id number title author { login } assignees(first: 20) { nodes { login } } repository { id } projectItems(first: 20) { nodes { project { id } } }
  timelineItems(since: $since, first: 25, itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT, LABELED_EVENT, UNLABELED_EVENT, CLOSED_EVENT, REOPENED_EVENT, RENAMED_TITLE_EVENT, ISSUE_COMMENT, PROJECT_V2_ITEM_STATUS_CHANGED_EVENT]) {
    pageInfo { hasNextPage }
    nodes { __typename
      ... on AssignedEvent { id createdAt actor { login } assignee { ... on User { login } } }
      ... on UnassignedEvent { id createdAt actor { login } assignee { ... on User { login } } }
      ... on LabeledEvent { id createdAt actor { login } label { name } }
      ... on UnlabeledEvent { id createdAt actor { login } label { name } }
      ... on ClosedEvent { id createdAt actor { login } stateReason }
      ... on ReopenedEvent { id createdAt actor { login } }
      ... on RenamedTitleEvent { id createdAt actor { login } previousTitle currentTitle }
      ... on IssueComment { id createdAt author { login } body }
      ... on ProjectV2ItemStatusChangedEvent { id createdAt actor { login } previousStatus status wasAutomated project { id } } } } } } }`,

	/** A watcher's access check, with the watcher's own token (notify.ts). */
	WatchAccess: `query WatchAccess($id: ID!) { node(id: $id) { ... on Issue { id } } }`,

	/* attachments (handlers/attachments.ts) */
	/** Card covers (handlers/items-cover.ts): which items of the covers map are still in the space's Project. */
	CoverItems: `query CoverItems($ids: [ID!]!) { nodes(ids: $ids) { ... on Issue { id projectItems(first: 20) { nodes { project { id } } } } } }`,
	AttachmentIssue: `query AttachmentIssue($id: ID!) { node(id: $id) { ... on Issue { number repository { name viewerPermission isEmpty defaultBranchRef { name } owner { login } } } } }`,

	/* live and search (handlers/live.ts) */
	CanRead: `query CanRead($id: ID!) { node(id: $id) { ... on ProjectV2 { id } } }`,
	Search: `query Search($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { __typename ... on Issue { ...IssueF body comments(last: 30) { nodes { body } } projectItems(first: 20) { nodes { ...SearchValuesF } } } }
  }
}
${ISSUE_F}${SEARCH_VALUES_F}`
} as const;

export type DocName = keyof typeof DOCS;
