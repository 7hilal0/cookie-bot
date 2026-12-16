import { SlashCommandBuilder } from 'discord.js';

export const commands = [
  new SlashCommandBuilder()
    .setName('chat')
    .setDescription('سولف مع البوت')
    .addStringOption((o) =>
      o.setName('message').setDescription('رسالتك').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('reset')
    .setDescription('امسح ذاكرة المحادثة في هذه القناة'),
  new SlashCommandBuilder()
    .setName('تعلم')
    .setDescription('كوكي يسألك أسئلة عن نفسه ويتعلم من إجاباتك (لبابا فقط)'),
  new SlashCommandBuilder().setName('ping').setDescription('اختبار سرعة البوت'),
].map((c) => c.toJSON());
