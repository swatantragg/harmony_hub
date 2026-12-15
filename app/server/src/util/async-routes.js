// Express 4 does not look at what a handler returns, so an `async` one that
// throws leaves a rejected promise nobody handles — and Node ends the process
// for that. One request with something unexpected in it took the server down
// for everybody. This hands such an error to the error handler, where an
// ordinary one already goes: the person gets a 500 with a reference, and
// everybody else notices nothing.
//
// Imported once, for its effect, before any request is served. Express 5 does
// this itself; drop it then.

import Layer from 'express/lib/router/layer.js';

Layer.prototype.handle_request = function handleRequest(req, res, next) {
  const fn = this.handle;
  if (fn.length > 3) return next(); // an error handler: not for an ordinary request
  try {
    const done = fn(req, res, next);
    if (typeof done?.catch === 'function') done.catch((err) => next(err ?? new Error('A request failed without saying why.')));
  } catch (err) {
    next(err);
  }
};
