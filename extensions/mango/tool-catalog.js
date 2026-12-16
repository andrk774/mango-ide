'use strict';
// Explicit Open VSX identities and pinned checksums. The gallery does not fetch on activation.
module.exports=[
  {
    "id": "ms-vscode.js-debug",
    "version": "1.151.0",
    "label": "JavaScript и TypeScript",
    "description": "Точки останова и переменные Node.js",
    "builds": {
      "universal": {
        "file": "1.151.0/file/ms-vscode.js-debug-1.151.0.vsix",
        "sha256": "d2192e1dc0475330b306f637e286189981f54ab498655e746a4d81aa3758a4a1"
      }
    }
  },
  {
    "id": "redhat.java",
    "version": "1.59.0",
    "label": "Java",
    "description": "Языковая служба, проекты Maven и Gradle",
    "builds": {
      "universal": {
        "file": "1.59.0/file/redhat.java-1.59.0.vsix",
        "sha256": "70d97083eb4a2fe9fd17fa8b70fe242fd86b60a88d0da2a9b3501526d9c05271"
      },
      "linux-x64": {
        "file": "linux-x64/1.59.0/file/redhat.java-1.59.0@linux-x64.vsix",
        "sha256": "775beeab48dd310142e939660dc14d326fe57704e565b3008e226f2359ffa383"
      },
      "win32-x64": {
        "file": "win32-x64/1.59.0/file/redhat.java-1.59.0@win32-x64.vsix",
        "sha256": "ee61c84b916e93f3b0d75b26cab423176a8036ca6964484e797b1a072355b440"
      },
      "darwin-arm64": {
        "file": "darwin-arm64/1.59.0/file/redhat.java-1.59.0@darwin-arm64.vsix",
        "sha256": "7b23ae139a409b7c131ec1582ceea1cfebce08e1aff148862dc62a7e4b96695b"
      }
    }
  },
  {
    "id": "vscjava.vscode-java-debug",
    "version": "0.60.0",
    "label": "Отладчик Java",
    "description": "Запуск и пошаговая отладка JVM",
    "builds": {
      "universal": {
        "file": "0.60.0/file/vscjava.vscode-java-debug-0.60.0.vsix",
        "sha256": "f09ebe358a7b08b3c17b21b8d8207b0649acad120eb6f1604dc4f15379f59d66"
      }
    }
  },
  {
    "id": "fwcd.kotlin",
    "version": "0.2.36",
    "label": "Kotlin",
    "description": "Языковой сервер Kotlin и отладка",
    "builds": {
      "universal": {
        "file": "0.2.36/file/fwcd.kotlin-0.2.36.vsix",
        "sha256": "79be50d4de08f29e0fabe30e9ee094eb86ce5eeae28bdd02bcc6dc6593453a2d"
      }
    }
  },
  {
    "id": "vscjava.vscode-maven",
    "version": "0.45.3",
    "label": "Maven",
    "description": "Проекты, цели и зависимости",
    "builds": {
      "universal": {
        "file": "0.45.3/file/vscjava.vscode-maven-0.45.3.vsix",
        "sha256": "2d7b30676793604e0c140ab0e5cc5a649d6af2fd9e0b2797911f86a9164654b0"
      }
    }
  },
  {
    "id": "vscjava.vscode-gradle",
    "version": "3.18.0",
    "label": "Gradle",
    "description": "Проекты и задачи сборки",
    "builds": {
      "universal": {
        "file": "3.18.0/file/vscjava.vscode-gradle-3.18.0.vsix",
        "sha256": "a0466d8e44b873d2a4e83155d4b7b68d4ff7d989a618f2f54513ae9d7c686dfa"
      }
    }
  },
  {
    "id": "ms-python.python",
    "version": "2026.14.0",
    "label": "Python",
    "description": "Интерпретаторы и виртуальные среды",
    "builds": {
      "universal": {
        "file": "2026.14.0/file/ms-python.python-2026.14.0.vsix",
        "sha256": "ab95ae47f4ad9e0afac45c49195446a48b4239121f7ce44c8809ae1915203a6e"
      },
      "linux-x64": {
        "file": "linux-x64/2026.14.0/file/ms-python.python-2026.14.0@linux-x64.vsix",
        "sha256": "c9ea6c59f87384b8a099b5b775e4447855bff6c9cb17d3f58c67e9d3034c6b20"
      },
      "win32-x64": {
        "file": "win32-x64/2026.14.0/file/ms-python.python-2026.14.0@win32-x64.vsix",
        "sha256": "57aa8341ba06c22a731a7f3c9c4762427ca8aee28a96bb67dcaac58c63aa7663"
      },
      "darwin-arm64": {
        "file": "darwin-arm64/2026.14.0/file/ms-python.python-2026.14.0@darwin-arm64.vsix",
        "sha256": "54d88c5cc7c49532a06ab2ebb682f0605bb598c4499038767fad2806f1107235"
      }
    }
  },
  {
    "id": "ms-python.debugpy",
    "version": "2026.6.0",
    "label": "Отладчик Python",
    "description": "Пошаговая отладка Python через debugpy",
    "builds": {
      "universal": {
        "file": "2026.6.0/file/ms-python.debugpy-2026.6.0.vsix",
        "sha256": "a5b8169877cbc836b997d7066e8dac164484c976df1c76cd6c0b0ef66a0163a2"
      },
      "linux-x64": {
        "file": "linux-x64/2026.6.0/file/ms-python.debugpy-2026.6.0@linux-x64.vsix",
        "sha256": "c7744af4bf72978f5792624a71c80e2b622a1118574fada3a903d70ac03d5bca"
      },
      "win32-x64": {
        "file": "win32-x64/2026.6.0/file/ms-python.debugpy-2026.6.0@win32-x64.vsix",
        "sha256": "f4a8ba033acc9a1e14bf53f124d8d0848318702bbb161f2a5e47ae3d3d756a67"
      },
      "darwin-arm64": {
        "file": "darwin-arm64/2026.6.0/file/ms-python.debugpy-2026.6.0@darwin-arm64.vsix",
        "sha256": "3425b5251b0f0642b569e64397effe72ab141d138abd966b567041baa5609b4b"
      }
    }
  },
  {
    "id": "golang.Go",
    "version": "0.58.0",
    "label": "Go",
    "description": "Языковой сервер gopls и отладчик Delve",
    "builds": {
      "universal": {
        "file": "0.58.0/file/golang.Go-0.58.0.vsix",
        "sha256": "bc638d118041fe91c2b437c7bc478adac9e1b9525490ab39770f4bf10f58a78d"
      }
    }
  },
  {
    "id": "jeanp413.open-remote-ssh",
    "version": "0.6.2",
    "label": "Open Remote – SSH",
    "description": "Удалённое окно для совместимых серверов",
    "builds": {
      "universal": {
        "file": "0.6.2/file/jeanp413.open-remote-ssh-0.6.2.vsix",
        "sha256": "0ef955eb76d553663be16e27a1814fa4eca5f9760cbc7c95874e485c7f336248"
      }
    }
  }
];
