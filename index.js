require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const {
  Client, GatewayIntentBits, PermissionFlagsBits,
  SlashCommandBuilder, REST, Routes, AttachmentBuilder,
} = require("discord.js");

const REQUIRED_INVITES = 10;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "invites.json");

if (!process.env.DISCORD_TOKEN || !process.env.CLIENT_ID || !process.env.GUILD_ID) {
  console.error("Configure DISCORD_TOKEN, CLIENT_ID e GUILD_ID.");
  process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch { return { members: {}, inviteOwners: {}, reward: null }; }
}
const data = loadData();

function saveData() {
  const temp = DATA_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, DATA_FILE);
}
function memberData(id) {
  if (!data.members[id]) data.members[id] = { count: 0, rewarded: false };
  return data.members[id];
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildInvites],
});
const inviteCache = new Map();

const commands = [
  new SlashCommandBuilder().setName("meulink").setDescription("Cria ou mostra seu link exclusivo de convite."),
  new SlashCommandBuilder().setName("convites").setDescription("Mostra seus convites válidos."),
  new SlashCommandBuilder()
    .setName("configurar-premio").setDescription("Define o arquivo enviado ao atingir 10 convites.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addAttachmentOption(o => o.setName("arquivo").setDescription("Arquivo da recompensa").setRequired(true)),
  new SlashCommandBuilder().setName("reenviar-premio").setDescription("Tenta enviar novamente sua recompensa."),
];

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID), {
    body: commands.map(c => c.toJSON()),
  });
  console.log("Comandos slash registrados.");
}

async function refreshInvites(guild) {
  const invites = await guild.invites.fetch();
  inviteCache.set(guild.id, new Map(invites.map(i => [i.code, i.uses ?? 0])));
}

async function deliverReward(guild, userId) {
  const record = memberData(userId);
  if (record.rewarded || record.count < REQUIRED_INVITES || !data.reward?.path) return false;
  try {
    const buffer = fs.readFileSync(data.reward.path);
    const user = await client.users.fetch(userId);
    const attachment = new AttachmentBuilder(buffer, { name: data.reward.name || "recompensa" });
    await user.send({
      content: "🎉 Parabéns! Você alcançou " + REQUIRED_INVITES + " convites válidos no servidor " + guild.name + ". Aqui está sua recompensa!",
      files: [attachment],
    });
    record.rewarded = true;
    saveData();
    console.log("Recompensa enviada para " + userId);
    return true;
  } catch (error) {
    console.error("Falha ao enviar recompensa para " + userId + ": " + error.message);
    return false;
  }
}

client.once("ready", async () => {
  console.log("Bot conectado como " + client.user.tag);
  try { await refreshInvites(await client.guilds.fetch(process.env.GUILD_ID)); }
  catch (error) { console.error("Erro ao carregar convites. Confira as permissões:", error.message); }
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
    const used = current.find(i => (i.uses ?? 0) > (previous.get(i.code) ?? 0));
    inviteCache.set(member.guild.id, new Map(current.map(i => [i.code, i.uses ?? 0])));
    if (!used) {
      console.log("Não foi possível identificar o convite usado por " + member.user.tag);
      return;
    }
    const inviterId = data.inviteOwners[used.code];
    if (!inviterId || inviterId === member.id) return;
    const record = memberData(inviterId);
    record.count += 1;
    saveData();
    console.log(member.user.tag + " entrou pelo convite de " + inviterId + ". Total: " + record.count);
    if (record.count >= REQUIRED_INVITES) await deliverReward(member.guild, inviterId);
  } catch (error) { console.error("Erro ao processar entrada:", error); }
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand() || interaction.guildId !== process.env.GUILD_ID) return;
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
      if (!channel) return interaction.editReply("Não encontrei canal com permissão para criar convites. Peça ao administrador para liberar Criar convite.");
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
      const left = Math.max(0, REQUIRED_INVITES - record.count);
      const status = record.rewarded ? "✅ Recompensa já enviada."
        : left === 0 ? "🎉 Meta atingida! A recompensa será enviada quando estiver configurada."
        : "Faltam **" + left + "** convite(s) para alcançar a meta.";
      return interaction.reply({
        content: "📨 **Seus convites válidos:** " + record.count + "/" + REQUIRED_INVITES + "\n" + status,
        ephemeral: true,
      });
    }

    if (interaction.commandName === "configurar-premio") {
      const file = interaction.options.getAttachment("arquivo", true);
      const response = await fetch(file.url);
      if (!response.ok) throw new Error("Não consegui baixar o arquivo enviado.");
      const safeName = path.basename(file.name).replace(/[^a-zA-Z0-9._-]/g, "_");
      const rewardPath = path.join(DATA_DIR, "reward-" + safeName);
      fs.writeFileSync(rewardPath, Buffer.from(await response.arrayBuffer()));
      data.reward = { path: rewardPath, name: safeName };
      saveData();
      await interaction.reply({
        content: "✅ Recompensa configurada: **" + file.name + "**. Quem atingir " + REQUIRED_INVITES + " convites válidos receberá o arquivo por DM.",
        ephemeral: true,
      });
      for (const [userId, record] of Object.entries(data.members)) {
        if (record.count >= REQUIRED_INVITES && !record.rewarded) await deliverReward(interaction.guild, userId);
      }
      return;
    }

    if (interaction.commandName === "reenviar-premio") {
      const record = memberData(interaction.user.id);
      if (record.rewarded) return interaction.reply({ content: "Sua recompensa já foi enviada anteriormente.", ephemeral: true });
      if (record.count < REQUIRED_INVITES) return interaction.reply({
        content: "Você tem " + record.count + "/" + REQUIRED_INVITES + " convites válidos.", ephemeral: true,
      });
      if (!data.reward?.path) return interaction.reply({
        content: "A recompensa ainda não foi configurada pela administração.", ephemeral: true,
      });
      await interaction.deferReply({ ephemeral: true });
      const sent = await deliverReward(interaction.guild, interaction.user.id);
      return interaction.editReply(sent ? "✅ Recompensa enviada por DM!" :
        "Não consegui enviar a DM. Confira se permite mensagens privadas deste servidor e tente novamente.");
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
