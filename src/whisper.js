import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { rateLimited } from './ai.js';

// نظام الهمس: /همس يرسل رسالة خاصة (اسم المرسل ظاهر دائماً) مع أزرار رد/حظر/إيقاف
const DIR = process.env.DATA_DIR || './data';
const FILE = path.join(DIR, 'whisper.json');

let db = { optout: [], blocked: {} };
try {
  db = { optout: [], blocked: {}, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
} catch {}
function save() {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db));
  fs.renameSync(FILE + '.tmp', FILE);
}

const canWhisper = (senderId, receiverId) =>
  !db.optout.includes(receiverId) && !(db.blocked[receiverId] ?? []).includes(senderId);

const limited = (id) => rateLimited(`wh:${id}`, 3, 10 * 60_000); // 3 همسات كل 10 دقائق

const buttons = (senderId) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`wh_reply:${senderId}`).setLabel('رد 💬').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`wh_block:${senderId}`).setLabel('حظر هذا الشخص 🚫').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('wh_optout').setLabel('لا أريد همسات 🔕').setStyle(ButtonStyle.Secondary)
  );

function deliver(toUser, from, text, guildName) {
  return toUser.send({
    content:
      `💌 **همسة** من **${from.name}** (@${from.username})` +
      (guildName ? ` — عبر سيرفر ${guildName}` : '') +
      `:\n>>> ${text}`,
    components: [buttons(from.id)],
    allowedMentions: { parse: [] },
  });
}

const sendError = (e) =>
  e?.code === 50007 ? 'ما قدرت أرسلها، خاصه مغلق أو لا يستقبل رسائل من البوتات 😕' : 'صار خطأ أثناء الإرسال 😅';

// يرجع true إذا تعامل مع التفاعل
export async function handleWhisperInteraction(i) {
  try {
    // ----- /همس -----
    if (i.isChatInputCommand() && i.commandName === 'همس') {
      const target = i.options.getUser('الشخص');
      const text = i.options.getString('الرسالة').trim();
      const eph = { ephemeral: true };
      if (target.bot) return void (await i.reply({ content: 'ما أقدر أهمس للبوتات 🤖', ...eph }));
      if (target.id === i.user.id) return void (await i.reply({ content: 'تهمس لنفسك؟ 😄', ...eph }));
      if (!canWhisper(i.user.id, target.id))
        return void (await i.reply({ content: 'هذا الشخص لا يستقبل همسات منك.', ...eph }));
      if (limited(i.user.id))
        return void (await i.reply({ content: 'على رسلك! 3 همسات فقط كل 10 دقائق ⏳', ...eph }));
      await i.deferReply(eph);
      const from = { id: i.user.id, username: i.user.username, name: i.member?.displayName ?? i.user.displayName };
      try {
        await deliver(target, from, text, i.guild?.name);
        await i.editReply('تم إرسال همستك ✅ (اسمك يظهر له)');
      } catch (e) {
        await i.editReply(sendError(e));
      }
      return true;
    }

    // ----- /همسات (تشغيل/إيقاف الاستقبال) -----
    if (i.isChatInputCommand() && i.commandName === 'همسات') {
      const on = i.options.getBoolean('استقبال');
      db.optout = db.optout.filter((x) => x !== i.user.id);
      if (!on) db.optout.push(i.user.id);
      save();
      await i.reply({ content: on ? 'تم تفعيل استقبال الهمسات ✅' : 'تم إيقاف الهمسات 🔕', ephemeral: true });
      return true;
    }

    // ----- الأزرار -----
    if (i.isButton() && i.customId.startsWith('wh_')) {
      const [kind, id] = i.customId.split(':');
      if (kind === 'wh_reply') {
        const modal = new ModalBuilder().setCustomId(`wh_modal:${id}`).setTitle('ردّك');
        modal.addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('text').setLabel('رسالتك').setStyle(TextInputStyle.Paragraph)
              .setMaxLength(1000).setRequired(true)
          )
        );
        await i.showModal(modal);
      } else if (kind === 'wh_block') {
        const list = (db.blocked[i.user.id] ??= []);
        if (!list.includes(id)) list.push(id);
        save();
        await i.reply('تم حظره ✅ لن تصلك همسات منه.');
      } else if (kind === 'wh_optout') {
        if (!db.optout.includes(i.user.id)) db.optout.push(i.user.id);
        save();
        await i.reply('تم إيقاف الهمسات 🔕 (ترجعها بالأمر /همسات)');
      }
      return true;
    }

    // ----- نافذة الرد -----
    if (i.isModalSubmit() && i.customId.startsWith('wh_modal:')) {
      const targetId = i.customId.split(':')[1];
      const text = i.fields.getTextInputValue('text').trim();
      if (!canWhisper(i.user.id, targetId)) return void (await i.reply('هذا الشخص لا يستقبل همسات منك.'));
      if (limited(i.user.id)) return void (await i.reply('على رسلك! 3 همسات فقط كل 10 دقائق ⏳'));
      try {
        const target = await i.client.users.fetch(targetId);
        await deliver(target, { id: i.user.id, username: i.user.username, name: i.user.displayName }, text, null);
        await i.reply('تم إرسال ردك ✅');
      } catch (e) {
        await i.reply(sendError(e));
      }
      return true;
    }
  } catch (err) {
    console.error('whisper error:', err);
    try {
      if (i.deferred || i.replied) await i.editReply('صار خطأ 😅');
      else await i.reply({ content: 'صار خطأ 😅', ephemeral: true });
    } catch {}
    return true;
  }
  return false;
}
