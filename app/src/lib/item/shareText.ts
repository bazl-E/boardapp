/** The comment that shares an item with someone: an @mention (which notifies them) and the optional message. */
export function shareComment(login: string, note: string): string {
	const msg = note.trim();
	return `@${login.replace(/^@/, '')} shared this work item with you.${msg ? `\n\n${msg}` : ''}`;
}
