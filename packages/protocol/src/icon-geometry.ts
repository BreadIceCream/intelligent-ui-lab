import svgPathParser, { type Command, type CommandMadeAbsolute } from 'svg-path-parser';
import { atField, fail, type Site } from './validation-data';

const { makeAbsolute, parseSVG } = svgPathParser;
const maxPathLength = 4096;
const maxViewBoxLength = 128;
const maxCommands = 256;
const maxGeometryValue = 8192;
const pathCharacters = /^[MmZzLlHhVvCcSsQqTtAaEe0-9+., \t\r\n-]+$/u;
const moveStart = /^[ \t\r\n]*[Mm]/u;
const svgNumber = String.raw`[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?`;
const space = String.raw`[ \t\r\n]`;
const separator = `(?:${space}*,${space}*|${space}+)`;
const viewBoxPattern = new RegExp(`^${space}*${Array(4).fill(`(${svgNumber})`).join(separator)}${space}*$`, 'u');
const invalidPath = '必须是以 M 或 m 开始并包含绘图命令的有效 SVG 路径';

function isBounded(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= maxGeometryValue;
}

function hasBoundedValues(command: Command | CommandMadeAbsolute): boolean {
  return Object.values(command).every(value => typeof value !== 'number' || isBounded(value));
}

function checkPath(value: unknown, site: Site): void {
  if (typeof value !== 'string') fail(site, invalidPath);
  if (value.length > maxPathLength) fail(site, `SVG 路径最多包含 ${maxPathLength} 个字符`);
  if (!pathCharacters.test(value) || !moveStart.test(value)) fail(site, invalidPath);

  let commands: Command[];
  try {
    commands = parseSVG(value);
  } catch {
    fail(site, invalidPath);
  }
  if (commands.length > maxCommands) fail(site, `SVG 路径最多包含 ${maxCommands} 个命令`);
  if (!commands.some(command => command.command !== 'moveto' && command.command !== 'closepath')) fail(site, invalidPath);

  if (!commands.every(hasBoundedValues)) {
    fail(site, `SVG 路径参数必须是绝对值不超过 ${maxGeometryValue} 的有限数值`);
  }
  let absolute: CommandMadeAbsolute[];
  try {
    absolute = makeAbsolute(commands);
  } catch {
    fail(site, invalidPath);
  }
  if (!absolute.every(hasBoundedValues)) {
    fail(site, `SVG 路径的绝对坐标必须在 −${maxGeometryValue} 到 ${maxGeometryValue} 之间`);
  }
}

function checkViewBox(value: unknown, site: Site): void {
  if (typeof value !== 'string') fail(site, 'viewBox 必须包含四个数值');
  if (value.length > maxViewBoxLength) fail(site, `viewBox 最多包含 ${maxViewBoxLength} 个字符`);
  const match = viewBoxPattern.exec(value);
  if (!match) fail(site, 'viewBox 必须包含四个数值，并用空白或逗号分隔');
  const [x, y, width, height] = match.slice(1).map(Number);
  if (!isBounded(x) || !isBounded(y)) fail(site, `viewBox 原点必须在 −${maxGeometryValue} 到 ${maxGeometryValue} 之间`);
  if (!(width >= 1 && width <= maxGeometryValue && height >= 1 && height <= maxGeometryValue)) {
    fail(site, `viewBox 宽高必须在 1 到 ${maxGeometryValue} 之间`);
  }
}

export function checkIconGeometry(props: { d?: unknown; viewBox?: unknown; fill?: unknown }, site: Site): void {
  const { d, viewBox, fill } = props;
  if (d === undefined) {
    if (viewBox !== undefined) fail(atField(site, 'viewBox'), '只有提供 d 的图标才可指定 viewBox');
    if (fill !== undefined) fail(atField(site, 'fill'), '只有提供 d 的图标才可指定 fill');
    return;
  }

  checkPath(d, atField(site, 'd'));
  if (viewBox !== undefined) checkViewBox(viewBox, atField(site, 'viewBox'));
}
