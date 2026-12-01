// SPDX-License-Identifier: LGPL-2.1-only
// #62: colours for the files of a setup that no bundled extension knows: devicetree sources and overlays,
// CMake and Kconfig. Grammars only: no language server, so nothing is reported in these files.

interface Rule { match?: string; begin?: string; end?: string; name?: string; captures?: Record<string, { name: string }>; patterns?: Rule[] }
export interface Grammar { id: string; scopeName: string; extensions: string[]; filenames: string[]; comment: string; patterns: Rule[] }

const string: Rule = { begin: '"', end: '"', name: 'string.quoted.double', patterns: [{ match: '\\\\.', name: 'constant.character.escape' }] };
const hash: Rule = { match: '#.*$', name: 'comment.line.number-sign' };

export const GRAMMARS: Grammar[] = [
    {
        id: 'devicetree', scopeName: 'source.devicetree', extensions: ['.dts', '.dtsi', '.dtso', '.overlay'], filenames: [], comment: '//',
        patterns: [
            { begin: '/\\*', end: '\\*/', name: 'comment.block' },
            { match: '//.*$', name: 'comment.line.double-slash' },
            { match: '^\\s*#\\s*(include|define|undef|ifdef|ifndef|if|elif|else|endif|pragma|error)\\b', name: 'keyword.control.directive' },
            string,
            { match: '<[^<>\\s]+\\.(h|dtsi?)>', name: 'string.quoted.other' },
            { match: '/(dts-v1|plugin|memreserve|bits|include|delete-node|delete-property|omit-if-no-ref|incbin)/', name: 'keyword.control' },
            { match: '&\\{[^}]*\\}|&[A-Za-z_][\\w]*', name: 'entity.name.type' },
            { match: '([A-Za-z_]\\w*)\\s*(:)(?!:)', captures: { 1: { name: 'entity.name.tag' } } },
            { match: '\\b0[xX][0-9a-fA-F]+(?:[uU]?[lL]*)\\b|\\b\\d+(?:[uU]?[lL]*)\\b', name: 'constant.numeric' },
            { match: '([A-Za-z0-9,._+?#-]+)(@[0-9a-fA-F,]+)?(?=\\s*\\{)', captures: { 1: { name: 'entity.name.function' }, 2: { name: 'constant.numeric' } } },
            { match: '([A-Za-z0-9,._+?#-]+)(?=\\s*[=;])', captures: { 1: { name: 'variable.other.property' } } },
            { match: '\\b[A-Z][A-Z0-9_]{2,}\\b', name: 'constant.other' },
        ],
    },
    {
        id: 'cmake', scopeName: 'source.cmake', extensions: ['.cmake'], filenames: ['CMakeLists.txt'], comment: '#',
        patterns: [
            hash, string,
            { match: '\\$(ENV|CACHE)?\\{[^}]*\\}', name: 'variable.other' },
            { match: '(?i)\\b(if|elseif|else|endif|foreach|endforeach|while|endwhile|function|endfunction|macro|endmacro|return|break|include)\\b(?=\\s*\\()', name: 'keyword.control' },
            { match: '([A-Za-z_]\\w*)(?=\\s*\\()', name: 'entity.name.function' },
            { match: '\\b(ON|OFF|TRUE|FALSE|YES|NO)\\b', name: 'constant.language' },
            { match: '\\b[A-Z][A-Z0-9_]{2,}\\b', name: 'constant.other' },
        ],
    },
    {
        id: 'kconfig', scopeName: 'source.kconfig', extensions: [], filenames: ['Kconfig'], comment: '#',
        patterns: [
            hash, string,
            { match: '^\\s*(config|menuconfig|choice|endchoice|menu|endmenu|mainmenu|if|endif|source|rsource|osource|orsource|comment)\\b', name: 'keyword.control' },
            { match: '^\\s*(bool|tristate|int|hex|string|def_bool|def_tristate|def_int|def_hex|def_string|prompt|default|depends on|select|imply|range|visible if|help)\\b', name: 'storage.type' },
            { match: '\\b(y|n|m|if|on)\\b', name: 'constant.language' },
            { match: '\\b0[xX][0-9a-fA-F]+\\b|\\b\\d+\\b', name: 'constant.numeric' },
            { match: '\\b[A-Z][A-Z0-9_]{2,}\\b', name: 'variable.other' },
        ],
    },
];
