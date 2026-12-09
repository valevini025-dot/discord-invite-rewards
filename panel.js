const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  PermissionFlagsBits,
} = require("discord.js");

const PANEL_CHANNEL_ID = "1580031192684695632";
const REQUIRED_INVITES = 10;
const PANEL_MARKER = "PRESENTINHOS_INVITE_PANEL_V1";

async function ensureInvitePanel(client, guild) {
  const channel = await guild.channels.fetch(PANEL_CHANNEL_ID).catch(() => null);
  if (!channel || !channel.isTextBased() || !channel.messages) {
    throw new Error("Canal do painel não encontrado ou não é um canal de texto: " + PANEL_CHANNEL_ID);
  }

  const recent = await channel.messages.fetch({ limit: 50 });
  const alreadyExists = recent.some(message =>
    message.author.id === client.user.id && message.content.includes(PANEL_MARKER)
  );
  if (alreadyExists) {
    console.log("Painel de convites já está publicado.");
    return;
  }

  const embed = new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle("🎁 CENTRAL DE CONVITES")
    .setDescription(
      "**Gere seu link exclusivo e acompanhe suas indicações.**\\n\\n" +
      "1. Selecione **CRIAR MEU LINK** para receber seu convite individual.\\n" +
      "2. Compartilhe o link com novos membros.\\n" +
      "3. A cada **10 membros convidados válidos**, o sistema abrirá automaticamente um ticket privado para atendimento.\\n\\n" +
      "Use **MEU PROGRESSO** para consultar sua contagem."
    )
    .setFooter({ text: "PRESENTINHOS PRA VCS • Sistema automático de convites" });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("invite_panel_create_link")
      .setLabel("CRIAR MEU LINK")
      .setEmoji("🔗")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("invite_panel_progress")
      .setLabel("MEU PROGRESSO")
      .setEmoji("📊")
      .setStyle(ButtonStyle.Secondary),
  );

  await channel.send({
    content: PANEL_MARKER,
    embeds: [embed],
    components: [row],
    allowedMentions: { parse: [] },
  });
  console.log("Painel de convites publicado no canal " + PANEL_CHANNEL_ID);
}

async function createOrGetInvite(interaction, data, inviteCache, saveData, client) {
  const oldCode = Object.keys(data.inviteOwners).find(code => data.inviteOwners[code] === interaction.user.id);
  if (oldCode) {
    const oldInvite = await interaction.guild.invites.fetch(oldCode).catch(() => null);
    if (oldInvite) return oldInvite.url;
    delete data.inviteOwners[oldCode];
  }

  const channel = interaction.guild.channels.cache.find(ch =>
    ch.isTextBased() && ch.permissionsFor(client.user)?.has(PermissionFlagsBits.CreateInstantInvite)
  );
  if (!channel) {
    throw new Error("Não encontrei canal com permissão para criar convites. A administração precisa liberar Criar convite.");
  }

  const invite = await channel.createInvite({
    maxAge: 0,
    maxUses: 0,
    unique: true,
    reason: "Link exclusivo de " + interaction.user.tag,
  });
  data.inviteOwners[invite.code] = interaction.user.id;
  const cache = inviteCache.get(interaction.guildId) || new Map();
  cache.set(invite.code, invite.uses ?? 0);
  inviteCache.set(interaction.guildId, cache);
  saveData();
  return invite.url;
}

async function handlePanelButton(interaction, data, memberData, inviteCache, saveData, client) {
  if (!interaction.isButton()) return false;

  if (interaction.customId === "invite_panel_create_link") {
    await interaction.deferReply({ ephemeral: true });
    try {
      const url = await createOrGetInvite(interaction, data, inviteCache, saveData, client);
      await interaction.editReply("🔗 **Seu link exclusivo está pronto!**\\n" + url);
    } catch (error) {
      console.error("Erro ao gerar link pelo painel:", error);
      await interaction.editReply(error.message);
    }
    return true;
  }

  if (interaction.customId === "invite_panel_progress") {
    const record = memberData(interaction.user.id);
    const progress = record.count % REQUIRED_INVITES;
    const left = REQUIRED_INVITES - progress;
    await interaction.reply({
      content:
        "📨 **Seus convites válidos:** " + record.count + "\\n" +
        "🎫 **Tickets abertos por metas:** " + (record.ticketsOpened || 0) + "\\n" +
        "📊 **Progresso para o próximo ticket:** " + progress + "/" + REQUIRED_INVITES + "\\n" +
        "Faltam **" + left + "** convite(s) para abrir o próximo ticket.",
      ephemeral: true,
    });
    return true;
  }

  return false;
}

module.exports = { ensureInvitePanel, handlePanelButton };
