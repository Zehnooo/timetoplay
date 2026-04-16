const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('t2p-setup')
  .setDescription('Post the T2P role sign-up message and configure the ping role')
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('Channel to post the role sign-up message in')
      .setRequired(true)
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

function buildSignupMessage() {
  const embed = new EmbedBuilder()
    .setTitle('🎮  Time To Play — Role Sign-Up')
    .setColor(0x5865f2)
    .setDescription(
      'Click the button below to get the **T2P** role.\n' +
      'You\'ll be mentioned whenever someone creates a Time To Play party.\n\n' +
      'Click again to remove the role.'
    );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('roleToggle')
      .setLabel('Toggle T2P')
      .setEmoji('🔔')
      .setStyle(ButtonStyle.Primary)
  );

  return { embeds: [embed], components: [row] };
}

module.exports = { data, buildSignupMessage };
