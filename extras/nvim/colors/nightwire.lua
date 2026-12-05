-- Nightwire for Neovim: the colors of themes/nightwire.json. Static Noir
-- ANSI colors, cyan focus, hot-pink activity. See INSTALL.md.
--
-- By default Normal has no background so Herdr's translucent panes show
-- through. For a solid #0a0a0a background, set before loading:
--   vim.g.nightwire_transparent = false
--
-- extras/test-nvim-colors.lua checks it against themes/nightwire.json.

vim.cmd 'hi clear'
if vim.fn.exists 'syntax_on' == 1 then
  vim.cmd 'syntax reset'
end
vim.o.background = 'dark'
vim.g.colors_name = 'nightwire'

local transparent = vim.g.nightwire_transparent ~= false

-- themes/nightwire.json (keep in step)
local c = {
  bg = '#0a0a0a',
  fg = '#ededed',
  selection = '#333333',
  cursor = '#ff3b30',
  canvas = '#080808',
  chrome = '#101012',
  surface = '#171719',
  popover = '#1c1c20',
  raised = '#26262b',
  hover = '#303038',
  selected = '#293332',
  border = '#3e4148',
  input = '#74cfd1',
  muted = '#b1b1ba',
  dim = '#85858e',
  accent = '#74f5e1',
  accent_fg = '#071311',
  working = '#ff49c6',
  blocked = '#ff6e64',
  done = '#b7e2a3',
  -- ANSI (Rex Static Noir)
  black = '#1a1a1a',
  red = '#ff4d42',
  green = '#9fd08a',
  yellow = '#e6c15c',
  blue = '#7fb2e8',
  magenta = '#d093d0',
  cyan = '#74cfd1',
  white = '#c9c9c9',
  bright_black = '#666666',
  bright_red = '#ff6e64',
  bright_green = '#b7e2a3',
  bright_yellow = '#f2d47c',
  bright_blue = '#9dc7f2',
  bright_magenta = '#e0aede',
  bright_cyan = '#93e1e2',
  bright_white = '#ffffff',
}

-- Mix color a into b by amount (0..1); used for diff, diagnostic and heading tints.
local function blend(a, b, amount)
  local function rgb(h)
    return tonumber(h:sub(2, 3), 16), tonumber(h:sub(4, 5), 16), tonumber(h:sub(6, 7), 16)
  end
  local ar, ag, ab = rgb(a)
  local br, bg, bb = rgb(b)
  local function mix(x, y)
    return math.floor(x * amount + y * (1 - amount) + 0.5)
  end
  return ('#%02x%02x%02x'):format(mix(ar, br), mix(ag, bg), mix(ab, bb))
end

local none = 'NONE'
local bg = transparent and none or c.bg

local groups = {
  -- Editor
  Normal = { fg = c.fg, bg = bg },
  NormalNC = { fg = c.fg, bg = bg },
  NormalFloat = { fg = c.fg, bg = c.popover },
  FloatBorder = { fg = c.border, bg = c.popover },
  FloatTitle = { fg = c.accent, bg = c.popover, bold = true },
  FloatFooter = { fg = c.dim, bg = c.popover },
  Cursor = { fg = c.bg, bg = c.cursor },
  lCursor = { link = 'Cursor' },
  CursorIM = { link = 'Cursor' },
  TermCursor = { link = 'Cursor' },
  CursorLine = { bg = c.surface },
  CursorColumn = { bg = c.surface },
  ColorColumn = { bg = c.chrome },
  CursorLineNr = { fg = c.accent, bold = true },
  LineNr = { fg = c.bright_black },
  SignColumn = { bg = bg },
  FoldColumn = { fg = c.border, bg = bg },
  Folded = { fg = c.muted, bg = c.chrome },
  Conceal = { fg = c.dim },
  NonText = { fg = c.border },
  Whitespace = { fg = c.raised },
  SpecialKey = { fg = c.border },
  EndOfBuffer = { fg = c.chrome },
  Visual = { bg = c.selection },
  VisualNOS = { bg = c.selection },
  Search = { fg = c.fg, bg = blend(c.working, c.bg, 0.35) },
  CurSearch = { fg = c.bg, bg = c.working, bold = true },
  IncSearch = { fg = c.bg, bg = c.working, bold = true },
  Substitute = { fg = c.bg, bg = c.working },
  MatchParen = { fg = c.working, bold = true, underline = true },
  WinSeparator = { fg = c.border },
  VertSplit = { link = 'WinSeparator' },
  StatusLine = { fg = c.muted, bg = c.chrome },
  StatusLineNC = { fg = c.dim, bg = c.chrome },
  WinBar = { fg = c.muted, bg = bg, bold = true },
  WinBarNC = { fg = c.dim, bg = bg },
  TabLine = { fg = c.dim, bg = c.chrome },
  TabLineFill = { bg = c.canvas },
  TabLineSel = { fg = c.accent, bg = c.raised, bold = true },
  Pmenu = { fg = c.fg, bg = c.popover },
  PmenuSel = { fg = c.accent, bg = c.selected, bold = true },
  PmenuKind = { fg = c.cyan, bg = c.popover },
  PmenuKindSel = { fg = c.accent, bg = c.selected },
  PmenuExtra = { fg = c.dim, bg = c.popover },
  PmenuExtraSel = { fg = c.muted, bg = c.selected },
  PmenuMatch = { fg = c.working, bg = c.popover, bold = true },
  PmenuMatchSel = { fg = c.working, bg = c.selected, bold = true },
  PmenuSbar = { bg = c.raised },
  PmenuThumb = { bg = c.hover },
  WildMenu = { link = 'PmenuSel' },
  QuickFixLine = { bg = c.selected, bold = true },
  Directory = { fg = c.blue },
  Title = { fg = c.accent, bold = true },
  Question = { fg = c.accent },
  MoreMsg = { fg = c.accent },
  ModeMsg = { fg = c.muted, bold = true },
  MsgArea = { fg = c.fg },
  ErrorMsg = { fg = c.blocked, bold = true },
  WarningMsg = { fg = c.yellow },
  SpellBad = { sp = c.blocked, undercurl = true },
  SpellCap = { sp = c.yellow, undercurl = true },
  SpellLocal = { sp = c.cyan, undercurl = true },
  SpellRare = { sp = c.magenta, undercurl = true },

  -- Diff
  DiffAdd = { bg = blend(c.green, c.bg, 0.16) },
  DiffChange = { bg = blend(c.blue, c.bg, 0.12) },
  DiffDelete = { fg = blend(c.red, c.bg, 0.6), bg = blend(c.red, c.bg, 0.14) },
  DiffText = { bg = blend(c.blue, c.bg, 0.3) },
  Added = { fg = c.green },
  Changed = { fg = c.yellow },
  Removed = { fg = c.red },
  diffAdded = { link = 'Added' },
  diffChanged = { link = 'Changed' },
  diffRemoved = { link = 'Removed' },

  -- Syntax
  Comment = { fg = c.dim },
  Constant = { fg = c.yellow },
  String = { fg = c.green },
  Character = { fg = c.green },
  Number = { fg = c.bright_yellow },
  Boolean = { fg = c.bright_yellow },
  Float = { link = 'Number' },
  Identifier = { fg = c.fg },
  Function = { fg = c.blue },
  Statement = { fg = c.magenta },
  Conditional = { link = 'Statement' },
  Repeat = { link = 'Statement' },
  Label = { fg = c.magenta },
  Operator = { fg = c.muted },
  Keyword = { fg = c.magenta },
  Exception = { fg = c.magenta },
  PreProc = { fg = c.bright_magenta },
  Include = { fg = c.bright_magenta },
  Define = { fg = c.bright_magenta },
  Macro = { fg = c.bright_magenta },
  PreCondit = { fg = c.bright_magenta },
  Type = { fg = c.cyan },
  StorageClass = { fg = c.magenta },
  Structure = { fg = c.cyan },
  Typedef = { fg = c.cyan },
  Special = { fg = c.bright_cyan },
  SpecialChar = { fg = c.working },
  Tag = { fg = c.blue },
  Delimiter = { fg = c.muted },
  SpecialComment = { fg = c.muted },
  Debug = { fg = c.red },
  Underlined = { underline = true },
  Ignore = { fg = c.border },
  Error = { fg = c.blocked },
  Todo = { fg = c.accent_fg, bg = c.accent, bold = true },

  -- Treesitter (anything not listed links to the groups above)
  ['@variable'] = { fg = c.fg },
  ['@variable.builtin'] = { fg = c.bright_red },
  ['@variable.parameter'] = { fg = c.white },
  ['@variable.member'] = { fg = c.bright_blue },
  ['@property'] = { fg = c.bright_blue },
  ['@constant.builtin'] = { fg = c.bright_yellow },
  ['@module'] = { fg = c.bright_cyan },
  ['@string.escape'] = { fg = c.working },
  ['@string.regexp'] = { fg = c.bright_green },
  ['@string.special.url'] = { fg = c.blue, underline = true },
  ['@function.builtin'] = { fg = c.bright_blue },
  ['@constructor'] = { fg = c.cyan },
  ['@keyword.return'] = { fg = c.magenta, bold = true },
  ['@type.builtin'] = { fg = c.bright_cyan },
  ['@punctuation.delimiter'] = { fg = c.muted },
  ['@punctuation.bracket'] = { fg = c.muted },
  ['@punctuation.special'] = { fg = c.working },
  ['@tag'] = { fg = c.magenta },
  ['@tag.attribute'] = { fg = c.bright_blue },
  ['@tag.delimiter'] = { fg = c.dim },
  ['@comment.todo'] = { link = 'Todo' },
  ['@comment.note'] = { fg = c.accent_fg, bg = c.cyan, bold = true },
  ['@comment.warning'] = { fg = c.bg, bg = c.yellow, bold = true },
  ['@comment.error'] = { fg = c.bg, bg = c.blocked, bold = true },
  ['@markup.heading'] = { fg = c.accent, bold = true },
  ['@markup.strong'] = { bold = true },
  ['@markup.italic'] = { italic = true },
  ['@markup.strikethrough'] = { strikethrough = true },
  ['@markup.link'] = { fg = c.blue },
  ['@markup.link.url'] = { fg = c.blue, underline = true },
  ['@markup.link.label'] = { fg = c.bright_cyan },
  ['@markup.raw'] = { fg = c.green },
  ['@markup.list'] = { fg = c.working },
  ['@markup.quote'] = { fg = c.muted, italic = true },
  ['@diff.plus'] = { link = 'Added' },
  ['@diff.minus'] = { link = 'Removed' },
  ['@diff.delta'] = { link = 'Changed' },
  ['@lsp.type.parameter'] = { link = '@variable.parameter' },
  ['@lsp.type.property'] = { link = '@property' },

  -- Diagnostics (Nightwire states: blocked, done)
  DiagnosticError = { fg = c.blocked },
  DiagnosticWarn = { fg = c.yellow },
  DiagnosticInfo = { fg = c.blue },
  DiagnosticHint = { fg = c.cyan },
  DiagnosticOk = { fg = c.done },
  DiagnosticUnderlineError = { sp = c.blocked, undercurl = true },
  DiagnosticUnderlineWarn = { sp = c.yellow, undercurl = true },
  DiagnosticUnderlineInfo = { sp = c.blue, undercurl = true },
  DiagnosticUnderlineHint = { sp = c.cyan, undercurl = true },
  DiagnosticUnderlineOk = { sp = c.done, undercurl = true },
  DiagnosticVirtualTextError = { fg = c.blocked, bg = blend(c.blocked, c.bg, 0.1) },
  DiagnosticVirtualTextWarn = { fg = c.yellow, bg = blend(c.yellow, c.bg, 0.1) },
  DiagnosticVirtualTextInfo = { fg = c.blue, bg = blend(c.blue, c.bg, 0.1) },
  DiagnosticVirtualTextHint = { fg = c.cyan, bg = blend(c.cyan, c.bg, 0.1) },
  DiagnosticVirtualTextOk = { fg = c.done, bg = blend(c.done, c.bg, 0.1) },
  DiagnosticUnnecessary = { fg = c.dim },
  DiagnosticDeprecated = { fg = c.dim, strikethrough = true },
  LspReferenceText = { bg = c.raised },
  LspReferenceRead = { bg = c.raised },
  LspReferenceWrite = { bg = c.raised, underline = true },
  LspInlayHint = { fg = c.dim, bg = c.chrome },
  LspSignatureActiveParameter = { fg = c.working, bold = true },
  LspInfoBorder = { link = 'FloatBorder' },

  -- mini.statusline: cyan focus, hot pink while inserting
  MiniStatuslineModeNormal = { fg = c.accent_fg, bg = c.accent, bold = true },
  MiniStatuslineModeInsert = { fg = c.bg, bg = c.working, bold = true },
  MiniStatuslineModeVisual = { fg = c.bg, bg = c.magenta, bold = true },
  MiniStatuslineModeReplace = { fg = c.bg, bg = c.blocked, bold = true },
  MiniStatuslineModeCommand = { fg = c.bg, bg = c.yellow, bold = true },
  MiniStatuslineModeOther = { fg = c.bg, bg = c.cyan, bold = true },
  MiniStatuslineDevinfo = { fg = c.muted, bg = c.raised },
  MiniStatuslineFilename = { fg = c.muted, bg = c.chrome },
  MiniStatuslineFileinfo = { fg = c.muted, bg = c.raised },
  MiniStatuslineInactive = { fg = c.dim, bg = c.chrome },

  -- Telescope
  TelescopeNormal = { link = 'NormalFloat' },
  TelescopeBorder = { link = 'FloatBorder' },
  TelescopeTitle = { link = 'FloatTitle' },
  TelescopePromptPrefix = { fg = c.accent, bg = c.popover },
  TelescopePromptCounter = { fg = c.dim, bg = c.popover },
  TelescopeSelection = { fg = c.fg, bg = c.selected, bold = true },
  TelescopeSelectionCaret = { fg = c.accent, bg = c.selected },
  TelescopeMultiSelection = { fg = c.working },
  TelescopeMatching = { fg = c.working, bold = true },

  -- which-key
  WhichKey = { fg = c.accent },
  WhichKeyGroup = { fg = c.magenta },
  WhichKeyDesc = { fg = c.fg },
  WhichKeySeparator = { fg = c.dim },
  WhichKeyNormal = { link = 'NormalFloat' },
  WhichKeyBorder = { link = 'FloatBorder' },
  WhichKeyValue = { fg = c.dim },

  -- gitsigns
  GitSignsAdd = { fg = c.green },
  GitSignsChange = { fg = c.yellow },
  GitSignsDelete = { fg = c.red },

  -- nvim-cmp
  CmpItemAbbrMatch = { fg = c.working, bold = true },
  CmpItemAbbrMatchFuzzy = { fg = c.working },
  CmpItemAbbrDeprecated = { fg = c.dim, strikethrough = true },
  CmpItemKind = { fg = c.cyan },
  CmpItemMenu = { fg = c.dim },

  -- fidget, harpoon, oil
  FidgetTitle = { fg = c.accent, bold = true },
  FidgetTask = { fg = c.dim },
  HarpoonBorder = { link = 'FloatBorder' },
  HarpoonWindow = { link = 'NormalFloat' },
  OilDir = { fg = c.blue, bold = true },

  -- mini.nvim
  MiniSurround = { link = 'IncSearch' },
  MiniCursorword = { bg = c.raised },

  -- indent-blankline (if enabled)
  IblIndent = { fg = c.raised, nocombine = true },
  IblScope = { fg = c.border, nocombine = true },

  -- render-markdown
  RenderMarkdownH1Bg = { bg = blend(c.accent, c.bg, 0.14) },
  RenderMarkdownH2Bg = { bg = blend(c.working, c.bg, 0.12) },
  RenderMarkdownH3Bg = { bg = blend(c.blue, c.bg, 0.12) },
  RenderMarkdownH4Bg = { bg = blend(c.magenta, c.bg, 0.12) },
  RenderMarkdownH5Bg = { bg = blend(c.yellow, c.bg, 0.1) },
  RenderMarkdownH6Bg = { bg = blend(c.green, c.bg, 0.1) },
  RenderMarkdownCode = { bg = c.chrome },
  RenderMarkdownCodeInline = { bg = c.surface },
  RenderMarkdownBullet = { fg = c.working },
}

for group, spec in pairs(groups) do
  vim.api.nvim_set_hl(0, group, spec)
end

local ansi = {
  c.black, c.red, c.green, c.yellow, c.blue, c.magenta, c.cyan, c.white,
  c.bright_black, c.bright_red, c.bright_green, c.bright_yellow,
  c.bright_blue, c.bright_magenta, c.bright_cyan, c.bright_white,
}
for i, color in ipairs(ansi) do
  vim.g['terminal_color_' .. (i - 1)] = color
end
