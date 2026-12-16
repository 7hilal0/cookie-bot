import 'dotenv/config';
import { Client, GatewayIntentBits, Events, Partials } from 'discord.js';
import { commands } from './commands.js';
import { chat, resetHistory, rateLimited, friendlyError } from './ai.js';

// مستخدمون مميزون (حسب اسم الحساب في ديسكورد)
const DAD_USERNAMES = new Set(['0deko9']);
const displayName = (u) => (DAD_USERNAMES.has(u.username) ? 'بابا هلال' : u.displayName);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages, // الرد في الخاص
    GatewayIntentBits.MessageContent, // فعّله من Developer Portal
  ],
  partials: [Partials.Channel, Partials.Message], // مطلوب لاستقبال رسائل الخاص
});

client.once(Events.ClientReady, async (c) => {
  console.log(`البوت شغال: ${c.user.tag} 🚀`);
  try {
    // تسجيل أوامر / تلقائياً عند كل تشغيل
    await c.application.commands.set(commands);
    console.log(`تم تسجيل ${commands.length} أوامر ✅`);
  } catch (err) {
    console.error('فشل تسجيل الأوامر:', err);
  }
});

client.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand()) return;
  try {
    if (i.commandName === 'ping') {
      return i.reply(`🏓 ${Math.round(client.ws.ping)}ms`);
    }
    if (i.commandName === 'reset') {
      resetHistory(i.channelId);
      return i.reply('تم مسح الذاكرة 🧹');
    }
    if (i.commandName === 'chat') {
      if (rateLimited(i.user.id)) return i.reply({ content: 'على رسلك! انتظر دقيقة ⏳', ephemeral: true });
      await i.deferReply();
      const reply = await chat(i.channelId, displayName(i.user), i.options.getString('message'));
      return i.editReply(reply);
    }
  } catch (err) {
    console.error(err);
    const msg = friendlyError(err);
    if (i.deferred || i.replied) await i.editReply(msg);
    else await i.reply({ content: msg, ephemeral: true });
  }
});

// الرد عند المنشن
client.on(Events.MessageCreate, async (m) => {
  if (m.author.bot) return;
  const isDM = !m.guild;
  // في السيرفر: يرد عند المنشن فقط. في الخاص: يرد على كل رسالة.
  if (!isDM && !m.mentions.has(client.user, { ignoreEveryone: true })) return;
  const text = m.content.replace(/<@!?\d+>/g, '').trim();
  if (!text) return m.reply('هلا! 👋');
  if (rateLimited(m.author.id)) return m.reply('على رسلك! انتظر دقيقة ⏳');
  try {
    await m.channel.sendTyping();
    m.reply(await chat(m.channelId, displayName(m.author), text));
  } catch (err) {
    console.error(err);
    m.reply(friendlyError(err));
  }
});

client.login(process.env.DISCORD_TOKEN);
