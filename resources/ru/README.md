# Russian language data for Mango IDE

Microsoft Corporation and the Russian community contributed the translations in
[MS-CEINTL.vscode-language-pack-ru 1.148.0](https://open-vsx.org/extension/MS-CEINTL/vscode-language-pack-ru).
They are distributed under the [MIT license](LICENSE.md). The license is copied
from [microsoft/vscode-loc](https://github.com/microsoft/vscode-loc/blob/main/LICENSE.md),
Git blob `1adca5b75d5d39e0bf1e9a7c06c9a43a09b1f27e`. Include it with the installed translations.

The compressed file contains only JSON data. The main catalog retains the mapping
of source modules to translated keys. Each of the 94 extension catalogs retains
its complete original JSON object. No package scripts, binaries or icons are used.
The build reads the checked-in data offline and checks the uncompressed SHA-256
and Code-OSS version.

## Rebuilding the catalog

Download the [pinned VSIX](https://open-vsx.org/api/MS-CEINTL/vscode-language-pack-ru/1.148.0/file/MS-CEINTL.vscode-language-pack-ru-1.148.0.vsix).
Its [published SHA-256](https://open-vsx.org/api/MS-CEINTL/vscode-language-pack-ru/1.148.0/file/MS-CEINTL.vscode-language-pack-ru-1.148.0.sha256)
is `f961ceac443284b149ced913701934ac93462b97091843212258196aa251de52`.
Run the following from the repository root using Python 3 and Node.js.

```sh
python3 scripts/prepare-ru-data.py MS-CEINTL.vscode-language-pack-ru-1.148.0.vsix
node scripts/ru-data.cjs
```
