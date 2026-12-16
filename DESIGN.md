# Pipsqueak design

## Puzzle model

A puzzle ID is `date/difficulty/edition`. Cells use row-major indices, and holes have no region. A move `{tile,a,b}` places the first pip face on cell `a` and the second on adjacent cell `b`. Every cell belongs to one connected region. Each piece has a tray index so duplicate domino values remain individually playable.

Generation uses a seeded PRNG to tile a rectangle, optionally remove a domino, assign pips, grow regions, and derive clues. The solver branches on the uncovered cell with the fewest legal placements. It prunes impossible partial sums, equalities, and differences, and counts nodes, forced moves, and guesses. Identical domino copies and reversed doubles are interchangeable. Search stops after two solutions or the node budget.

The classifier considers board footprint, piece count, clue mix, and solver effort. Its effort score is `nodes + 2 × guesses − 0.25 × forced`. Easy uses six dominoes and a score up to 95. Medium uses seven or eight and scores 12–330. Hard uses nine or ten and scores 30–1100. A truncated search cannot qualify. The generator prefers a proven unique board, refining ambiguous clues by splitting connected regions. It can retain a verified in-band board with multiple solutions. Only rules, geometry and tray values are stored and served. The validator checks a submitted placement directly.

## Boundaries and storage

All three Durable Object classes use SQLite. `storage.kv` below refers to the synchronous key-value interface inside the object’s SQLite database.

| Object name | Durable state |
| --- | --- |
| `PuzzleStore(date)` | `puzzles(difficulty PK,edition,body)` holds public puzzle JSON. A private random signing key authenticates stateless guest start receipts for that date. |
| `PuzzleStore("queue")` | KV `cursor={day,slot}` and `end`. Cron extends the horizon through today + 60. Each alarm materializes one missing date/difficulty and advances the cursor after the write. |
| `InstanceRoom(instanceId)` | `tickets(token PK,person,expires)` holds one-use, 30-second upgrade tickets. KV holds the latest race deadline and verified finishes. Hibernatable sockets retain identity, join time, session expiry, difficulty and aggregate progress in serialized attachments. |
| `GuildLeaderboard("guild/"+guildId)` or `("channel/"+channelId)` | `attempts(user,puzzle,start,active,total,race)` keys clocks by user/puzzle. `finishes(user,puzzle,race,elapsed)` makes a repeated submission idempotent. `results(user,date,difficulty,name,elapsed,undos)` has one daily best per user and difficulty. |

The Worker exchanges the authorization code, retrieves the Discord user, checks membership with the bot-authenticated activity-instance endpoint, and derives the room and scoreboard from the returned location. An expiring HMAC-signed session authorizes subsequent requests. Guest moves, histories, clocks after pause, and scores live in local storage. Discord board drafts are also saved locally, scoped by user and guild or DM.

## Room protocol

The client requests a ticket with `POST /api/room-ticket`, then opens `/api/room?instance=…&ticket=…`. Discord uses the `/.proxy` prefix. The server consumes the ticket atomically. The first connected player hosts, with ownership transferring on disconnect. Reconnecting clients get a full snapshot and the current race deadline.

| Direction | JSON shape | Behavior |
| --- | --- | --- |
| Client → room | `{"type":"progress","difficulty":"easy","percent":50,"elapsed":12000,"solved":false}` | Updates aggregate progress. A claimed finish must match server-verified state. Extra fields are discarded. |
| Host → room | `{"type":"race.start","difficulty":"hard"}` | Records a unique race ID and a deadline five seconds ahead, resets room progress, and broadcasts. An alarm wakes the room at the deadline. |
| Room → clients | `{"type":"room","now":1730000000000,"host":"user-id","players":[…],"race":null}` | Sent on join, progress, verified finish, race, and departure. Players contain only `id,name,avatar,difficulty,percent,elapsed,solved`. |
| Room → client | `{"type":"error","message":"…"}` | Describes a rejected room action. |

During a race, `race` is `{id,date,difficulty,at}`. Clients estimate server clock offset from `now`, switch to the chosen difficulty, lock placements during the countdown, and resume at `at`. The room uses `acceptWebSocket`, `getWebSockets`, serialized attachments, and the Durable Object WebSocket lifecycle methods. [Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

## Timing and ranking

`GET /api/daily` returns today’s boards and the next midnight in the configured timezone. The date is checked again at submission. `POST /api/clock` starts, pauses, or resumes a run. A visible Discord client renews its clock every 15 seconds. The server limits an abandoned interval to 35 seconds. A new room race gives the current puzzle a fresh attempt.

`POST /api/solve` accepts `{id,moves,elapsed,undos,startToken?}`. It checks tile identity, holes, adjacency, overlap, coverage, all region clues, and elapsed-time bounds. For a ranked solve, the reported time must agree with server-measured active time within four seconds or eight percent, whichever is larger. The server records its measured milliseconds. The Activity and the slash command display daily times to the millisecond. Fewer undos break equal-time ties. Players with equal milliseconds and undo counts share a rank, so two first-place finishes are followed by third place. A faster verified race finish can improve the daily best. All-time stats aggregate distinct solved days per difficulty. A streak remains live through today if the last solve was yesterday.

`GET /api/leaderboard?difficulty=easy` returns daily standings, all-time standings and the caller’s stats. `POST /api/share` reconstructs a verified result and posts it to the session channel. The guild stores `shares(user,puzzle,channel,elapsed,nonce,posted)` and reuses the same Discord message nonce on retries. Once Discord confirms delivery, further requests for that result and channel return success from storage. The slash-command endpoint verifies Discord’s Ed25519 signature, answers signed pings, posts daily standings, and answers its Launch button with Discord’s Activity launch response.
