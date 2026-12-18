import {
  ApiError,
  deleteSeen,
  deleteWatchlist,
  postReactionRating,
  postReactionSeen,
  postWatchlist,
} from "./api";
import type { MovieRequest } from "./movieView";
import type { SendOptions } from "./reactionQueue";

/** Sends one request of a movie action (a reaction with its `session_id`, or taking a mark off). */
export async function sendMovieRequest(
  request: MovieRequest,
  { keepalive }: SendOptions,
): Promise<void> {
  switch (request.kind) {
    case "rating":
      await postReactionRating(request.movieId, request.value, request.sessionId, keepalive);
      return;
    case "seen":
      await postReactionSeen(request.movieId, request.type, request.sessionId, keepalive);
      return;
    case "want":
      await postWatchlist(request.movieId, request.sessionId, keepalive);
      return;
    case "unseen":
      await ignoreNotFound(deleteSeen(request.movieId, keepalive));
      return;
    case "unwant":
      await ignoreNotFound(deleteWatchlist(request.movieId, keepalive));
      return;
  }
}

/** Already off: as the user wanted. */
async function ignoreNotFound(request: Promise<unknown>): Promise<void> {
  try {
    await request;
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
}
