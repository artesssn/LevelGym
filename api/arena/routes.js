/* /api/arena and /api/social: the LevelGym Arena and the social side over http. Every route needs a
 * signed-in profile; the rules live in arena.js and social.js. ARENA=off answers 404
 * { code: 'arena-off' } on every one of them. */
import { ArenaError } from './arena.js';
import { SocialError } from './social.js';

export function arenaRoutes({ json, readBody, readSession, arena, social, on }) {
  const guard = fn => async (req, res) => {
    if (!on) return json(res, 404, { error: 'the Arena is off on this server', code: 'arena-off' });
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    try { return await fn(req, res, user); }
    catch (e) {
      if (e instanceof ArenaError || e instanceof SocialError) return json(res, e.status, { error: e.message, code: e.code });
      throw e;
    }
  };
  const query = req => new URL(req.url, 'http://x').searchParams;
  return {
    'GET /api/arena': guard(async (req, res, user) => json(res, 200, arena.overview(user.id, { follows: social.followsOf(user.id), friends: social.friendsOf(user.id) }))),
    'POST /api/arena/challenge': guard(async (req, res, user) => json(res, 200, arena.challenge(user.id, await readBody(req)))),
    'POST /api/arena/respond': guard(async (req, res, user) => json(res, 200, arena.respond(user.id, await readBody(req)))),
    'GET /api/social/people': guard(async (req, res, user) => json(res, 200, { people: social.people(user.id, query(req).get('q') || '') })),
    'GET /api/social/profile': guard(async (req, res, user) => json(res, 200, social.profile(user.id, query(req).get('id')))),
    'POST /api/social/follow': guard(async (req, res, user) => json(res, 200, social.follow(user.id, await readBody(req)))),
    'GET /api/social/feed': guard(async (req, res, user) => json(res, 200, social.feed(user.id))),
  };
}
