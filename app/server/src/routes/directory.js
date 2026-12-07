// Artists, Songs and Events as directories: see services/directory.js.
import express from 'express';
import { authenticate, problem } from '../middleware/auth.js';
import { DIRECTORY_KINDS, directory, directoryEntry } from '../services/directory.js';

export const directoryRouter = express.Router();
directoryRouter.use(authenticate);

const kindOf = (req, res) => {
  const kind = String(req.params.kind ?? '');
  if (!Object.hasOwn(DIRECTORY_KINDS, kind)) {
    problem(res, 404, 'Not Found', `There is no ${kind} directory. Try artists, songs or events.`);
    return null;
  }
  return kind;
};

directoryRouter.get('/:kind', (req, res) => {
  const kind = kindOf(req, res);
  if (!kind) return;
  const rows = directory(kind).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  res.json({ kind, section: DIRECTORY_KINDS[kind].section, data: rows, total: rows.length });
});

directoryRouter.get('/:kind/:name', (req, res) => {
  const kind = kindOf(req, res);
  if (!kind) return;
  const name = String(req.params.name ?? '').slice(0, 200);
  const entry = directoryEntry(kind, name);
  if (!entry) {
    return problem(res, 404, 'Not Found', `No ${DIRECTORY_KINDS[kind].one} called “${name}”. It may have been renamed or deleted in Manage tags.`);
  }
  res.json({ kind, section: DIRECTORY_KINDS[kind].section, ...entry });
});
