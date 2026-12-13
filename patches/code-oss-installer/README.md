# Inno Setup language overlays

These files replace the older translations in the pinned Code OSS checkout.
They match the installed `innosetup@6.4.1` compiler (message format 6.4.0+).
Translator attribution comments are preserved in each file.

| File | Source |
| --- | --- |
| `Default.hu.isl` | `innosetup@6.4.1/bin/Languages/Hungarian.isl` |
| `Default.ko.isl` | `innosetup@6.4.1/bin/Languages/Korean.isl` |
| `Default.zh-cn.isl` | `Files/Languages/Unofficial/ChineseSimplified.isl` in the pinned Inno Setup source below |
| `Default.zh-tw.isl` | `Files/Languages/Unofficial/ChineseTraditional.isl` in the pinned Inno Setup source below, with Mango corrections |

Pinned source: [jrsoftware/issrc, Inno Setup 6.4.1](https://github.com/jrsoftware/issrc/tree/5ca28c62ce06dd39c95ef4e4dacdca5c5934e669).

Mango adds five extraction messages to Traditional Chinese and removes the obsolete
`%1` argument from `ConfirmDeleteSharedFile2`. The Portuguese architecture-message
argument is corrected in the product `messages.pt-br.isl` patch. Other bundled
compiler translations remain provided by the frozen npm installation.

`scripts/check-installer-localization.cjs` resolves the actual `[Languages]` entries
and merges their base and product files. It checks required base/custom messages and
numeric arguments before a native build. An absent compiler message whose English
default is empty is allowed; translated newline placement and argument repetition
may differ. UTF-8 and the legacy code pages used by the bundled languages are read
without silently replacing invalid characters.
