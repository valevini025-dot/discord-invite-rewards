const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  PermissionFlagsBits,
} = require("discord.js");

const PANEL_CHANNEL_ID = "1580031192684695632";
const CLONE_PANEL_CHANNEL_ID = "1580042481033023519";
const CLONE_PANEL_MARKER = "KSSYSTEM_CLONE_PANEL_V1";
const CLONE_PANEL_BUTTON_ID = "kssystem_send_access_dm";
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
      "**Gere seu link exclusivo e acompanhe suas indicações.**\n\n" +
      "1. Selecione **CRIAR MEU LINK** para receber seu convite individual.\n" +
      "2. Compartilhe o link com novos membros.\n" +
      "3. A cada **10 membros convidados válidos**, o sistema abrirá automaticamente um ticket privado para atendimento.\n\n" +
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

async function ensureClonePanel(client, guild) {
  const channel = await guild.channels.fetch(CLONE_PANEL_CHANNEL_ID).catch(() => null);
  if (!channel || !channel.isTextBased() || !channel.messages) {
    throw new Error("Canal do painel KSSYSTEM não encontrado ou não é um canal de texto: " + CLONE_PANEL_CHANNEL_ID);
  }
  const recent = await channel.messages.fetch({ limit: 50 });
  const alreadyExists = recent.some(message => message.author.id === client.user.id && message.content.includes(CLONE_PANEL_MARKER));
  if (alreadyExists) { console.log("Painel KSSYSTEM já está publicado."); return; }
  const embed = new EmbedBuilder()
    .setColor(0x00D9FF)
    .setTitle("🖥️ KSSYSTEM • CENTRAL DE ACESSO")
    .setDescription("🚀 **Clone seu servidor em instantes!**\n\nRápido, prático e seguro. Tenha acesso ao painel KSSYSTEM e comece em poucos cliques.\n\n📩 Clique no botão abaixo para receber o link e a senha por mensagem privada.")
    .setFooter({ text: "KSSYSTEM • Sistema de acesso" });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(CLONE_PANEL_BUTTON_ID).setLabel("RECEBER ACESSO").setEmoji("📩").setStyle(ButtonStyle.Primary)
  );
  await channel.send({ content: CLONE_PANEL_MARKER, embeds: [embed], components: [row], allowedMentions: { parse: [] } });
  console.log("Painel KSSYSTEM publicado no canal " + CLONE_PANEL_CHANNEL_ID);
}

async function handleClonePanelButton(interaction) {
  if (!interaction.isButton() || interaction.customId !== CLONE_PANEL_BUTTON_ID) return false;
  await interaction.deferReply({ ephemeral: true });
  try {
    await interaction.user.send({ embeds: [
      new EmbedBuilder().setColor(0x00D9FF).setTitle("🔐 KSSYSTEM • SEU ACESSO")
        .setDescription("Seu acesso ao painel está pronto!\n\n🌐 **LINK DO PAINEL**\nhttps://kssystemtools.netlify.app/\n\n🔑 **SENHA DE ACESSO**\nKSSYSTEM2026\n\nGuarde esses dados e compartilhe apenas com pessoas autorizadas.")
        .setFooter({ text: "KSSYSTEM • Acesso enviado automaticamente" })
    ] });
    await interaction.editReply("✅ Enviei o link e a senha para sua mensagem privada!");
  } catch (error) {
    console.error("Não foi possível enviar o acesso KSSYSTEM por DM:", error);
    await interaction.editReply("❌ Não consegui enviar sua DM. Ative a opção de receber mensagens privadas deste servidor e tente novamente.");
  }
  return true;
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
      await interaction.editReply("🔗 **Seu link exclusivo está pronto!**\n" + url);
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
        "📨 **Seus convites válidos:** " + record.count + "\n" +
        "🎫 **Tickets abertos por metas:** " + (record.ticketsOpened || 0) + "\n" +
        "📊 **Progresso para o próximo ticket:** " + progress + "/" + REQUIRED_INVITES + "\n" +
        "Faltam **" + left + "** convite(s) para abrir o próximo ticket.",
      ephemeral: true,
    });
    return true;
  }

  return false;
}

module.exports = { ensureInvitePanel, handlePanelButton, ensureClonePanel, handleClonePanelButton };
