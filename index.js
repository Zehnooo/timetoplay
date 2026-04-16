require('dotenv').config();

const { Client, GatewayIntentBits, MessageFlags, REST, Routes } = require('discord.js');
const { data: t2pData, buildPartyMessage, buildTimeChoices } = require('./commands/t2p');
const { data: setupData, buildSignupMessage } = require('./commands/setup');
const { getGuildConfig, setGuildConfig } = require('./guild-config');
const games = require('./games.json');

const { BOT_TOKEN, CLIENT_ID } = process.env;

/**
 * messageId -> {
 *   game: string,
 *   timeValue: string,
 *   slots: (string|null)[],
 *   busy: string[],
 *   channelId: string,
 *   expiresAt: number,
 *   expired: boolean,
 *   closedByHost: boolean,
 *   timer: Timeout|null
 * }
 */
const parties = new Map();

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once('clientReady', async () => {
  console.log(`Logged in as ${client.user.username}`);

  const rest = new REST().setToken(BOT_TOKEN);
  try {
    await rest.put(Routes.applicationCommands(CLIENT_ID), {
      body: [t2pData.toJSON(), setupData.toJSON()],
    });
    console.log('Slash commands registered globally.');
  } catch (err) {
    console.error('Failed to register commands:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isAutocomplete()) {
      await handleAutocomplete(interaction);
      return;
    }

    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === 't2p') await handleT2PCommand(interaction);
      if (interaction.commandName === 't2p-setup') await handleSetupCommand(interaction);
      return;
    }

    if (interaction.isButton()) {
      if (interaction.customId === 'roleToggle') {
        await handleRoleToggle(interaction);
      } else {
        await handleButtonClick(interaction);
      }
    }
  } catch (err) {
    console.error('Unhandled interaction error:', err);
  }
});

// ─── Autocomplete ────────────────────────────────────────────────────────────

async function handleAutocomplete(interaction) {
  const focused = interaction.options.getFocused(true);
  const input = focused.value.toLowerCase();

  if (focused.name === 'game') {
    const matches = games
      .filter((g) => g.toLowerCase().includes(input))
      .slice(0, 25)
      .map((g) => ({ name: g, value: g }));
    await interaction.respond(matches);
    return;
  }

  if (focused.name === 'time') {
    const choices = buildTimeChoices().filter((c) => c.name.toLowerCase().includes(input));
    await interaction.respond(choices.slice(0, 25));
  }
}

// ─── /t2p-setup ──────────────────────────────────────────────────────────────

async function handleSetupCommand(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const channel = interaction.options.getChannel('channel');

  if (!interaction.guildId) {
    await interaction.editReply('This command must be used inside a server.');
    return;
  }

  const guild = interaction.guild ?? await client.guilds.fetch(interaction.guildId).catch(() => null);

  if (!guild) {
    await interaction.editReply("Couldn't access this server. Make sure the bot is added as a server member (not just a user app) — check the pinned setup instructions.");
    return;
  }

  // Fetch roles fresh from the API rather than relying on cache
  let role;
  try {
    const roles = await guild.roles.fetch();
    role = roles.find((r) => r.name === 'T2P');

    if (!role) {
      role = await guild.roles.create({
        name: 'T2P',
        color: 0xFFD700,
        mentionable: true,
        reason: 'Created by T2P bot setup',
      });
    }
  } catch (err) {
    console.error('Failed to find/create T2P role:', err);
    await interaction.editReply(
      'Failed to create the **T2P** role. Make sure the bot has the **Manage Roles** permission.'
    );
    return;
  }

  try {
    await channel.send(buildSignupMessage());
  } catch (err) {
    console.error('Failed to post signup message:', err);
    await interaction.editReply(
      `Created the **${role.name}** role but couldn't post to ${channel}. Make sure the bot has **Send Messages** permission there.`
    );
    return;
  }

  setGuildConfig(interaction.guildId, { t2pRoleId: role.id });

  await interaction.editReply(
    `Done! Sign-up message posted in ${channel}. The **${role.name}** role will be pinged whenever a party is created.`
  );
}

// ─── /t2p ────────────────────────────────────────────────────────────────────

async function handleT2PCommand(interaction) {
  const game = interaction.options.getString('game');
  const playerCount = interaction.options.getInteger('players');
  const timeValue = interaction.options.getString('time');

  const now = Date.now();
  const expiresAt = timeValue === 'now'
    ? now + 15 * 60_000
    : parseInt(timeValue) * 1000 + 15 * 60_000;

  const slots = new Array(playerCount).fill(null);
  slots[0] = interaction.user.id;

  const tempId = `temp_${now}`;
  const tempParty = {
    game, timeValue, slots, busy: [],
    channelId: interaction.channelId,
    expiresAt, expired: false, closedByHost: false,
  };
  parties.set(tempId, tempParty);

  // Ping T2P role if configured
  const { t2pRoleId } = getGuildConfig(interaction.guildId);
  let content;
  if (t2pRoleId) {
    const timeText = timeValue === 'now' ? '' : ` at <t:${timeValue}:t>`;
    content = `<@&${t2pRoleId}> — <@${interaction.user.id}> wants to play **${game}**${timeText}`;
  }

  const { resource: { message: reply } } = await interaction.reply({
    content,
    ...buildPartyMessage(tempParty, tempId),
    withResponse: true,
  });

  parties.delete(tempId);

  const party = {
    game, timeValue, slots, busy: [],
    channelId: interaction.channelId,
    expiresAt, expired: false, closedByHost: false,
    timer: null,
  };
  party.timer = scheduleExpiry(reply.id, expiresAt);
  parties.set(reply.id, party);

  await interaction.editReply({ content, ...buildPartyMessage(party, reply.id) });
}

// ─── Button: role toggle ──────────────────────────────────────────────────────

async function handleRoleToggle(interaction) {
  const { t2pRoleId } = getGuildConfig(interaction.guildId);

  if (!t2pRoleId) {
    await interaction.reply({
      content: 'T2P role not set up yet. Ask an admin to run `/t2p-setup`.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const member = interaction.member;
  const hasRole = member.roles.cache.has(t2pRoleId);

  try {
    if (hasRole) {
      await member.roles.remove(t2pRoleId);
      await interaction.reply({ content: '🔕  Removed your **T2P** role.', flags: MessageFlags.Ephemeral });
    } else {
      await member.roles.add(t2pRoleId);
      await interaction.reply({ content: '🔔  You\'ll now be pinged when a Time To Play party is created!', flags: MessageFlags.Ephemeral });
    }
  } catch (err) {
    console.error('Failed to toggle T2P role:', err);
    await interaction.reply({
      content: 'Failed to update your role. The bot needs its role to be ranked above the **T2P** role in Server Settings → Roles.',
      flags: MessageFlags.Ephemeral,
    });
  }
}

// ─── Button: join / leave / busy ─────────────────────────────────────────────

async function handleButtonClick(interaction) {
  const [action, messageId] = interaction.customId.split(':');
  const party = parties.get(messageId);

  if (!party || party.expired) {
    await interaction.reply({
      content: party ? 'This party has already expired.' : 'This party no longer exists.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const userId = interaction.user.id;

  if (action === 'join') {
    if (party.slots.includes(userId)) {
      await interaction.reply({ content: "You're already in this party!", flags: MessageFlags.Ephemeral });
      return;
    }

    const openIndex = party.slots.indexOf(null);
    if (openIndex === -1) {
      await interaction.reply({ content: 'Sorry, this party is full!', flags: MessageFlags.Ephemeral });
      return;
    }

    party.busy = party.busy.filter((id) => id !== userId);
    party.slots[openIndex] = userId;

    if (party.slots.every(Boolean)) {
      clearTimeout(party.timer);
      party.timer = null;
    }
  } else if (action === 'leave') {
    const slotIndex = party.slots.indexOf(userId);

    if (slotIndex === -1) {
      await interaction.reply({ content: "You're not in this party.", flags: MessageFlags.Ephemeral });
      return;
    }

    if (slotIndex === 0) {
      const filledCount = party.slots.filter(Boolean).length;

      // Host is the only member — close the party instead of blocking
      if (filledCount === 1) {
        party.expired = true;
        party.closedByHost = true;
        clearTimeout(party.timer);
        party.timer = null;
        parties.delete(messageId);
        await interaction.update(buildPartyMessage(party, messageId));
        return;
      }

      await interaction.reply({
        content: "You created this party and can't leave while others are in it.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const wasFull = party.slots.every(Boolean);
    party.slots[slotIndex] = null;

    if (wasFull && !party.timer) {
      const delay = party.expiresAt - Date.now();
      if (delay <= 0) {
        expireParty(messageId);
        return;
      }
      party.timer = scheduleExpiry(messageId, party.expiresAt);
    }
  } else if (action === 'busy') {
    if (party.slots.includes(userId)) {
      await interaction.reply({
        content: "You're already in the party! Leave first if you can't make it.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (party.busy.includes(userId)) {
      party.busy = party.busy.filter((id) => id !== userId);
    } else {
      party.busy.push(userId);
    }
  }

  await interaction.update(buildPartyMessage(party, messageId));
}

// ─── Expiry ───────────────────────────────────────────────────────────────────

function scheduleExpiry(messageId, expiresAt) {
  const delay = Math.max(0, expiresAt - Date.now());
  return setTimeout(() => expireParty(messageId), delay);
}

async function expireParty(messageId) {
  const party = parties.get(messageId);
  if (!party || party.expired) return;

  party.expired = true;
  clearTimeout(party.timer);
  party.timer = null;

  try {
    const channel = await client.channels.fetch(party.channelId);
    const message = await channel.messages.fetch(messageId);
    await message.edit(buildPartyMessage(party, messageId));
  } catch (err) {
    console.error('Failed to update expired party message:', err);
  }

  parties.delete(messageId);
}

client.on('error', (err) => console.error('Discord client error:', err));

client.login(BOT_TOKEN);
