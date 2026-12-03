// C0 and C1 controls (ESC among them) and the bidi overrides: a repo never steers the terminal.
const CONTROL = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;
const CONTROL_BUT_NEWLINE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;

// Repo text for one line of the terminal: printable, at most `max` characters.
export const oneLine = (text: string, max = 200): string => text.replace(CONTROL, '').slice(0, max);

// Repo or build output of several lines: printable, its line breaks kept.
export const printable = (text: string): string => text.replace(CONTROL_BUT_NEWLINE, '');
