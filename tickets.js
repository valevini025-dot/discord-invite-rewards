const { ChannelType, PermissionFlagsBits } = require("discord.js");

const REQUIRED_INVITES = 10;
const OWNER_ROLE_ID = "1580033816746266725";
const TICKET_CATEGORY_NAME = "🎫 TICKETS";

function channelSlug(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-")
    .replace(/^-|-$/g, "").slice(0, 35) || "membro";
}

async function getOrCreateCategory(guild, client, ownerRole) {
  const existing = guild.channels.cache.find(ch =>
    ch.type === ChannelType.GuildCategory && ch.name === TICKET_CATEGORY_NAME
  );
  if (existing) return existing;

  return guild.channels.create({
    name: TICKET_CATEGORY_NAME,
    type: ChannelType.GuildCategory,
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: ownerRole.id, allow: [PermissionFlagsBits.ViewChannel] },
      { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] },
    ],
    reason: "Categoria automática dos tickets por metas de convite",
  });
}

async function createMilestoneTicket(guild, userId, milestone, client) {
  const ownerRole = await guild.roles.fetch(OWNER_ROLE_ID).catch(() => null);
  if (!ownerRole) throw new Error("Cargo de dono não encontrado: " + OWNER_ROLE_ID);

  const member = await guild.members.fetch(userId);
  const category = await getOrCreateCategory(guild, client, ownerRole);
  const ticket = await guild.channels.create({
    name: "ticket-" + channelSlug(member.user.username) + "-" + milestone,
    type: ChannelType.GuildText,
    parent: category.id,
    topic: "Ticket automático de " + member.user.tag + " ao atingir " + milestone + " convites válidos.",
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
      { id: ownerRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageMessages] },
      { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels] },
    ],
    reason: "Membro atingiu " + milestone + " convites válidos",
  });

  await ticket.send({
    content: "🎉 **Meta de convites concluída!**\\nOlá, " + member + "! Você alcançou **" + milestone + " convites válidos** no servidor.\\n\\nEste ticket privado foi aberto para atendimento. A equipe responsável foi notificada.\\n\\n<@&" + OWNER_ROLE_ID + ">",
    allowedMentions: { parse: [], roles: [OWNER_ROLE_ID], users: [], repliedUser: false },
  });
  console.log("Ticket " + ticket.name + " criado para " + member.user.tag);
}

async function processTicketMilestones(guild, userId, data, memberData, saveData, client) {
  const record = memberData(userId);
  if (!Number.isInteger(record.ticketsOpened)) record.ticketsOpened = 0;

  while (record.count >= (record.ticketsOpened + 1) * REQUIRED_INVITES) {
    const milestone = (record.ticketsOpened + 1) * REQUIRED_INVITES;
    await createMilestoneTicket(guild, userId, milestone, client);
    record.ticketsOpened += 1;
    saveData();
  }
}

module.exports = { processTicketMilestones, REQUIRED_INVITES };
