'use strict';
// Code-OSS encryptionMainService delegates to safeStorage (DPAPI / Keychain).
// Linux requires a verified non-basic_text backend; public extension API cannot attest it.
class SecretStore{
  constructor(secrets,platform=process.platform){this.secrets=secrets;this.platform=platform;}
  get supported(){return ['win32','darwin'].includes(this.platform);}
  async load(){if(!this.supported)return null;return await this.secrets.get('mango.openai.key')||null;}
  async save(value){if(!this.supported)throw new Error('Защищённый backend не подтверждён; используйте сеансовый ключ');await this.secrets.store('mango.openai.key',value);if(await this.secrets.get('mango.openai.key')!==value)throw new Error('Хранилище не подтвердило сохранение');}
  async clear(){await this.secrets.delete('mango.openai.key');}
}
module.exports={SecretStore};
