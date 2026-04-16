const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('t2p')
  .setDescription('Create a Time To Play party post')
  .addStringOption((opt) =>
    opt.setName('game').setDescription('What game are you playing?').setRequired(true).setAutocomplete(true)
  )
  .addIntegerOption((opt) =>
    opt
      .setName('players')
      .setDescription('Total party size (including you)')
      .setRequired(true)
      .setMinValue(2)
      .setMaxValue(20)
  )
  .addStringOption((opt) =>
    opt
      .setName('time')
      .setDescription('When do you want to play?')
      .setRequired(true)
      .setAutocomplete(true)
  );

/**
 * Generates autocomplete choices: "Now" plus 15-minute increments for the next 6 hours.
 * @returns {{ name: string, value: string }[]}
 */
function buildTimeChoices() {
  const now = Date.now();
  const nextQuarterMs = Math.ceil((now + 60_000) / (15 * 60_000)) * (15 * 60_000);

  const choices = [{ name: 'Now', value: 'now' }];

  for (let i = 0; i < 24; i++) {
    const t = new Date(nextQuarterMs + i * 15 * 60_000);
    const unix = Math.floor(t.getTime() / 1000);
    const h = t.getHours();
    const m = t.getMinutes().toString().padStart(2, '0');
    const ampm = h >= 12 ? 'PM' : 'AM';
    choices.push({ name: `${h % 12 || 12}:${m} ${ampm}`, value: unix.toString() });
  }

  return choices;
}

/**
 * Builds the embed + buttons from current party state.
 *
 * @param {{
 *   game: string,
 *   timeValue: string,
 *   slots: (string|null)[],
 *   busy: string[],
 *   expiresAt: number,
 *   expired: boolean,
 *   closedByHost?: boolean
 * }} party
 * @param {string} messageId
 */
function buildPartyMessage(party, messageId) {
  const filled = party.slots.filter(Boolean).length;
  const total = party.slots.length;
  const isFull = filled === total;
  const isExpired = party.expired === true;
  const hostAlone = filled === 1 && !isFull;

  const color = isExpired      ? 0x747f8d
    : isFull                   ? 0xe74c3c
    : filled / total >= 0.5    ? 0xf39c12
    :                            0x57f287;

  const timeDisplay = party.timeValue === 'now'
    ? '**Now**'
    : `<t:${party.timeValue}:t>`;

  const expiryUnix = Math.floor(party.expiresAt / 1000);

  const slotLines = party.slots.map((userId, i) => {
    const isHost = i === 0;
    if (userId) return `> ✅  <@${userId}>${isHost ? '  *(host)*' : ''}`;
    return `> ⬜  *open*`;
  });

  const embed = new EmbedBuilder()
    .setTitle(`🎮  ${party.game}`)
    .setColor(color)
    .addFields(
      { name: '🕐  When', value: timeDisplay, inline: true },
      { name: '👥  Spots', value: `${filled} / ${total} filled`, inline: true },
      { name: '⏳  Expires', value: isExpired ? '*—*' : `<t:${expiryUnix}:R>`, inline: true },
      { name: '🎯  Party', value: slotLines.join('\n') },
    );

  if (party.busy && party.busy.length > 0) {
    embed.addFields({
      name: '😴  Can\'t Make It',
      value: party.busy.map((id) => `> ❌  <@${id}>`).join('\n'),
    });
  }

  if (isExpired) {
    const reason = party.closedByHost ? 'Party closed by host' : 'Party expired';
    embed.setFooter({ text: reason });
  } else {
    embed.setFooter({ text: isFull ? 'Party full — timer paused' : 'Awaiting players' });
  }

  const joinBtn = new ButtonBuilder()
    .setCustomId(`join:${messageId}`)
    .setLabel('Join Party')
    .setEmoji('✅')
    .setStyle(ButtonStyle.Success)
    .setDisabled(isFull || isExpired);

  // Label shifts to "Close Party" when host is the only member
  const leaveBtn = new ButtonBuilder()
    .setCustomId(`leave:${messageId}`)
    .setLabel(hostAlone ? 'Close Party' : 'Leave')
    .setEmoji(hostAlone ? '🔒' : '🚪')
    .setStyle(hostAlone ? ButtonStyle.Secondary : ButtonStyle.Danger)
    .setDisabled(isExpired);

  const busyBtn = new ButtonBuilder()
    .setCustomId(`busy:${messageId}`)
    .setLabel('Busy')
    .setEmoji('😴')
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(isExpired);

  const row = new ActionRowBuilder().addComponents(joinBtn, leaveBtn, busyBtn);

  return { embeds: [embed], components: isExpired ? [] : [row] };
}

module.exports = { data, buildPartyMessage, buildTimeChoices };
