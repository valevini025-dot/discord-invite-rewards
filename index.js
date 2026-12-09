require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const { Client, GatewayIntentBits, PermissionFlagsBits, SlashCommandBuilder, REST, Routes } = require("discord.js");
const { processTicketMilestones, REQUIRED_INVITES } = require("./tickets");
const { ensureInvitePanel, handlePanelButton, ensureClonePanel, handleClonePanelButton } = require("./panel");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "invites.json");

if (!process.env.DISCORD_TOKEN || !process.env.CLIENT_ID || !process.env.GUILD_ID) {
  console.error("Configure DISCORD_TOKEN, CLIENT_ID e GUILD_ID.");
  process.exit(1);
}
fs.mkdirSync(DATA_DIR, { recursive: true });

function loadData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch { return { members: {}, inviteOwners: {} }; }
}
const data = loadData();
if (!data.countedMembers) data.countedMembers = {};

function saveData() {
  const temp = DATA_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, DATA_FILE);
}
function memberData(id) {
  if (!data.members[id]) data.members[id] = { count: 0, ticketsOpened: 0 };
  if (!Number.isInteger(data.members[id].ticketsOpened)) data.members[id].ticketsOpened = 0;
  return data.members[id];
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildInvites],
});
const inviteCache = new Map();

const commands = [
  new SlashCommandBuilder().setName("meulink").setDescription("Cria ou mostra seu link exclusivo de convite."),
  new SlashCommandBuilder().setName("convites").setDescription("Mostra seus convites válidos e o progresso para o próximo ticket."),
];

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID), {
    body: commands.map(command => command.toJSON()),
  });
  console.log("Comandos slash registrados.");
}

async function refreshInvites(guild) {
  const invites = await guild.invites.fetch();
  inviteCache.set(guild.id, new Map(invites.map(invite => [invite.code, invite.uses ?? 0])));
}

client.once("ready", async () => {
  console.log("Bot conectado como " + client.user.tag);
  try {
    const guild = await client.guilds.fetch(process.env.GUILD_ID);
    await refreshInvites(guild);
    await ensureInvitePanel(client, guild);
    await ensureClonePanel(client, guild);
  } catch (error) {
    console.error("Erro ao preparar o servidor/painel. Confira as permissões:", error.message);
  }
});

client.on("inviteCreate", invite => {
  const cache = inviteCache.get(invite.guild.id) || new Map();
  cache.set(invite.code, invite.uses ?? 0);
  inviteCache.set(invite.guild.id, cache);
});

client.on("inviteDelete", invite => {
  const cache = inviteCache.get(invite.guild.id);
  if (cache) cache.delete(invite.code);
  delete data.inviteOwners[invite.code];
  saveData();
});

client.on("guildMemberAdd", async member => {
  if (member.guild.id !== process.env.GUILD_ID || member.user.bot) return;
  try {
    const previous = inviteCache.get(member.guild.id) || new Map();
    const current = await member.guild.invites.fetch();
    const used = current.find(invite => (invite.uses ?? 0) > (previous.get(invite.code) ?? 0));
    inviteCache.set(member.guild.id, new Map(current.map(invite => [invite.code, invite.uses ?? 0])));

    if (!used) {
      console.log("Não foi possível identificar o convite usado por " + member.user.tag);
      return;
    }

    const inviterId = data.inviteOwners[used.code];
    if (!inviterId || inviterId === member.id) return;

    if (data.countedMembers[member.id]) {
      console.log(member.user.tag + " já foi contabilizado anteriormente; convite ignorado.");
      return;
    }
    data.countedMembers[member.id] = inviterId;
    const record = memberData(inviterId);
    record.count += 1;
    saveData();
    console.log(member.user.tag + " entrou pelo convite de " + inviterId + ". Total: " + record.count);

    await processTicketMilestones(member.guild, inviterId, data, memberData, saveData, client);
  } catch (error) {
    console.error("Erro ao processar entrada ou criar ticket:", error);
  }
});

client.on("interactionCreate", async interaction => {
  if (interaction.guildId !== process.env.GUILD_ID) return;
  if (interaction.isButton()) {
    if (await handleClonePanelButton(interaction)) return;
    await handlePanelButton(interaction, data, memberData, inviteCache, saveData, client);
    return;
  }
  if (!interaction.isChatInputCommand()) return;
  try {
    if (interaction.commandName === "meulink") {
      await interaction.deferReply({ ephemeral: true });
      const oldCode = Object.keys(data.inviteOwners).find(code => data.inviteOwners[code] === interaction.user.id);
      if (oldCode) {
        const oldInvite = await interaction.guild.invites.fetch(oldCode).catch(() => null);
        if (oldInvite) return interaction.editReply("🔗 Seu link exclusivo:\nhttps://discord.gg/" + oldCode);
        delete data.inviteOwners[oldCode];
      }

      const channel = interaction.guild.channels.cache.find(ch =>
        ch.isTextBased() && ch.permissionsFor(client.user)?.has(PermissionFlagsBits.CreateInstantInvite)
      );
      if (!channel) {
        return interaction.editReply("Não encontrei canal com permissão para criar convites. Peça à administração para liberar **Criar convite**.");
      }

      const invite = await channel.createInvite({
        maxAge: 0, maxUses: 0, unique: true, reason: "Link exclusivo de " + interaction.user.tag,
      });
      data.inviteOwners[invite.code] = interaction.user.id;
      const cache = inviteCache.get(interaction.guildId) || new Map();
      cache.set(invite.code, invite.uses ?? 0);
      inviteCache.set(interaction.guildId, cache);
      saveData();
      return interaction.editReply("🔗 Seu link exclusivo:\n" + invite.url);
    }

    if (interaction.commandName === "convites") {
      const record = memberData(interaction.user.id);
      const progress = record.count % REQUIRED_INVITES;
      const left = REQUIRED_INVITES - progress;
      return interaction.reply({
        content:
          "📨 **Seus convites válidos:** " + record.count + "\n" +
          "🎫 **Tickets abertos por metas:** " + record.ticketsOpened + "\n" +
          "📊 **Progresso para o próximo ticket:** " + progress + "/" + REQUIRED_INVITES + "\n" +
          "Faltam **" + left + "** convite(s) para abrir o próximo ticket.",
        ephemeral: true,
      });
    }
  } catch (error) {
    console.error("Erro no comando:", error);
    const message = "Ocorreu um erro ao executar o comando. Avise a administração.";
    if (interaction.deferred || interaction.replied) await interaction.editReply(message).catch(() => {});
    else await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
  }
});

(async () => {
  await registerCommands();
  await client.login(process.env.DISCORD_TOKEN);
})().catch(error => {
  console.error("Falha ao iniciar o bot:", error);
  process.exit(1);
});
