// Tags the Drive sync and reconciliation used to stamp on every row they
// adopted. Nobody chose them and they say nothing the "New" badge does not, so
// they are never offered as a tag to pick. Rows adopted before the sync
// stopped stamping them still carry them.
//
// A module of its own, with nothing imported, so the sync's tests can mock the
// vocabulary without losing this.

export const PLACEHOLDER_TAGS = ['Imported', 'Adopted'];

const key = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const KEYS = new Set(PLACEHOLDER_TAGS.map(key));

export const isPlaceholderTag = (name) => KEYS.has(key(name));
