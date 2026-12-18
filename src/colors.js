import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags,
  PermissionFlagsBits as P, StringSelectMenuBuilder,
} from 'discord.js';
import { isBotAdmin } from './perms.js';
import { renderColorsPanel } from './toppic.js';

// ===== ألوان الأسماء: /الوان (للإدارة) ينزّل لوحة، وكل عضو يختار لون اسمه =====
// كل لون = رتبة اسمها "🎨 <الاسم>"، والبوت ينشئها تلقائياً أول مرة
export const COLORS = [
  { hex: 'F7C5C2', name: 'وردي فاتح' },
  { hex: 'D2E7EA', name: 'أزرق ثلجي' },
  { hex: 'FFE7B1', name: 'كريمي' },
  { hex: 'C7BCE5', name: 'لافندر' },
  { hex: '6A1E1E', name: 'عنابي' },
  { hex: 'B7D2A5', name: 'أخضر فاتح' },
  { hex: '8F84C5', name: 'بنفسجي' },
  { hex: 'F3A798', name: 'خوخي' },
  { hex: '578FC6', name: 'أزرق' },
  { hex: 'FFFFFF', name: 'أبيض' },
  { hex: '000000', name: 'أسود' },
  { hex: '002348', name: 'كحلي' },
  { hex: '164F24', name: 'أخضر غامق' },
  { hex: 'CC935D', name: 'كراميل' },
  { hex: 'A65A89', name: 'توتي' },
  { hex: '873B3B', name: 'أحمر داكن' },
  { hex: '6E643B', name: 'زيتي' },
  { hex: '666666', name: 'رمادي' },
  { hex: '9EC18C', name: 'نعناعي' },
  { hex: 'FFF25F', name: 'أصفر' },
];
const PREFIX = '🎨 ';
const roleName = (c) => PREFIX + c.name;
// ديسكورد يعتبر 000000 "بدون لون"، فالأسود الحقيقي 010101
const roleColor = (c) => (c.hex === '000000' ? 0x010101 : parseInt(c.hex, 16));
const isColorRole = (r) => COLORS.some((c) => r.name === roleName(c));

const eph = (content) => ({ content, flags: MessageFlags.Ephemeral });

let imgP = null; // الصورة ثابتة، نرسمها مرة وحدة
const panelImage = () =>
  (imgP ??= renderColorsPanel({
    title: 'ألوان الأسماء',
    subtitle: 'اختر لونك من القائمة تحت، ويتغير لون اسمك في السيرفر',
    colors: COLORS,
  }).catch((e) => { imgP = null; throw e; }));

function panelMessage(png) {
  const embed = new EmbedBuilder()
    .setColor(0x0a84ff)
    .setTitle('🎨 ألوان الأسماء')
    .setDescription('اختر لونك من القائمة، ويتغير لون اسمك على طول.\nتبي ترجع بدون لون؟ اضغط **شيل لوني**.')
    .setImage('attachment://colors.png');
  const menu = new StringSelectMenuBuilder()
    .setCustomId('color_pick')
    .setPlaceholder('🎨 اختر لون اسمك')
    .addOptions(COLORS.map((c, k) => ({ label: `${k + 1}. ${c.name}`, description: `#${c.hex}`, value: String(k) })));
  return {
    embeds: [embed],
    files: [{ attachment: png, name: 'colors.png' }],
    components: [
      new ActionRowBuilder().addComponents(menu),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('color_clear').setLabel('شيل لوني').setEmoji('🧽').setStyle(ButtonStyle.Secondary)
      ),
    ],
  };
}

// يتأكد إن رتب الألوان موجودة، وينشئ الناقص تحت أعلى رتبة للبوت (عشان اللون يبان فوق الرتب الثانية)
async function ensureRoles(guild) {
  const me = guild.members.me ?? (await guild.members.fetchMe());
  await guild.roles.fetch();
  let created = 0;
  for (const c of COLORS) {
    if (guild.roles.cache.find((r) => r.name === roleName(c))) continue;
    await guild.roles.create({ name: roleName(c), color: roleColor(c), permissions: [], mentionable: false, hoist: false, reason: 'ألوان الأسماء (كوكي)' });
    created++;
  }
  // نرفع رتب الألوان تحت رتبة البوت مباشرة (بنفس ترتيب القائمة)، عشان اللون يغلب ألوان الرتب الثانية
  const top = me.roles.highest.position - 1;
  const mine = COLORS.map((c) => guild.roles.cache.find((r) => r.name === roleName(c))).filter(Boolean);
  if (top >= mine.length) {
    await guild.roles.setPositions(mine.map((r, k) => ({ role: r.id, position: top - k }))).catch((e) => console.error('[colors] ترتيب الرتب:', e?.message ?? e));
  }
  return created;
}

export async function handleColorsInteraction(i) {
  // ----- /الوان (للإدارة): ينزّل اللوحة -----
  if (i.isChatInputCommand() && i.commandName === 'الوان') {
    if (!i.guild) return void (await i.reply(eph('هذا الأمر يعمل داخل السيرفر فقط'))) ?? true;
    if (!isBotAdmin(i)) return void (await i.reply(eph('هذا الأمر للإدارة فقط 🔒'))) ?? true;
    const ch = i.options.getChannel('الروم') ?? i.channel;
    if (!i.appPermissions?.has(P.ManageRoles)) {
      return void (await i.reply(eph('أحتاج صلاحية **Manage Roles** عشان أسوي رتب الألوان 😕'))) ?? true;
    }
    const perms = ch?.permissionsFor?.(i.client.user);
    if (!perms?.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles])) {
      return void (await i.reply(eph(`ما أقدر أرسل في ${ch}: أحتاج View Channel و Send Messages و Embed Links و Attach Files 😕`))) ?? true;
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const created = await ensureRoles(i.guild);
      await ch.send(panelMessage(await panelImage()));
      await i.editReply(`✅ نزّلت لوحة الألوان في ${ch}${created ? ` وسويت ${created} رتبة لون` : ''}.\n-# لو لون عضو ما بان، ارفع رتبتي فوق رتبه الملونة.`);
    } catch (e) {
      console.error('[colors] panel:', e);
      await i.editReply('ما قدرت أنزّل اللوحة 😕 تأكد إن رتبتي عالية وعندي Manage Roles.');
    }
    return true;
  }

  // ----- اختيار لون / شيل اللون -----
  const pick = i.isStringSelectMenu() && i.customId === 'color_pick';
  const clear = i.isButton() && i.customId === 'color_clear';
  if (!pick && !clear) return false;
  if (!i.guild) return true;

  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const member = await i.guild.members.fetch(i.user.id);
    const old = member.roles.cache.filter(isColorRole);

    if (clear) {
      if (old.size) await member.roles.remove([...old.keys()], 'شيل لون الاسم');
      return void (await i.editReply(old.size ? '🧽 شلت لونك، رجع اسمك عادي.' : 'ما عندك لون أصلاً 🙂')) ?? true;
    }

    const c = COLORS[Number(i.values[0])];
    if (!c) return void (await i.editReply('لون غير معروف 🤔')) ?? true;
    let role = i.guild.roles.cache.find((r) => r.name === roleName(c));
    if (!role) {
      await ensureRoles(i.guild);
      role = i.guild.roles.cache.find((r) => r.name === roleName(c));
    }
    if (!role?.editable) return void (await i.editReply('ما أقدر أعطيك هذا اللون: رتبتي لازم تكون فوق رتب الألوان 😕')) ?? true;

    const remove = [...old.keys()].filter((id) => id !== role.id);
    if (remove.length) await member.roles.remove(remove, 'تغيير لون الاسم');
    if (!member.roles.cache.has(role.id)) await member.roles.add(role, 'لون الاسم');
    await i.editReply(`✅ صار لون اسمك **${c.name}** (#${c.hex}) 🎨`);
  } catch (e) {
    console.error('[colors] pick:', e);
    await i.editReply('صار خطأ وما تغير لونك 😕 جرّب مرة ثانية.').catch(() => {});
  }
  return true;
}
