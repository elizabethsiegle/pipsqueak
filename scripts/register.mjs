const { DISCORD_CLIENT_ID: id, DISCORD_BOT_TOKEN: token, DISCORD_TEST_GUILD: guild } = process.env;
if (!id || !token) throw new Error('Set DISCORD_CLIENT_ID and DISCORD_BOT_TOKEN in the environment.');
const path =
  'https://discord.com/api/v10/applications/' + id + (guild ? '/guilds/' + guild : '') + '/commands';
// POST upserts only the named slash command, preserving the Activity entry point.
const reply = await fetch(path, {
  method: 'POST',
  headers: { Authorization: 'Bot ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: 'pipsqueak',
    description: 'Show today’s Pipsqueak leaderboard and launch the daily board.',
    type: 1,
    ...(guild ? {} : { integration_types: [0, 1], contexts: [0, 1, 2] }),
    options: [
      {
        type: 3,
        name: 'difficulty',
        description: 'Daily difficulty',
        choices: ['easy', 'medium', 'hard'].map((value) => ({ name: value, value })),
      },
    ],
  }),
});
if (!reply.ok) throw new Error('Registration failed (' + reply.status + '): ' + (await reply.text()));
console.log('Registered /pipsqueak ' + (guild ? 'in the test guild.' : 'globally.'));
