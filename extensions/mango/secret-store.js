'use strict';
// Linux is enabled only by the Mango native workbench's live attestation.
// Stock Code-OSS and unavailable/basic_text backends fail closed.
const linuxProviders=new Set(['gnome_libsecret','gnome_keyring','gnome_any','kwallet','kwallet5','kwallet6']);
class SecretStore{
  constructor(secrets,platform=process.platform,attest){this.secrets=secrets;this.platform=platform;this.attest=attest;}
  get supported(){return ['win32','darwin'].includes(this.platform)||this.platform==='linux'&&typeof this.attest==='function';}
  async requireProtected(){
    if(!this.supported)throw new Error('Защищённый backend не подтверждён; используйте сеансовый ключ');
    if(this.platform==='linux'){
      const status=await this.attest();
      if(status?.version!==1||status.platform!=='linux'||status.available!==true||status.storageType!=='persisted'||!linuxProviders.has(status.provider))throw new Error('Системное хранилище Linux недоступно; используйте сеансовый ключ');
    }
  }
  async load(slot='mango.openai.key'){if(!this.supported)return null;await this.requireProtected();return await this.secrets.get(slot)||null;}
  async save(value,slot='mango.openai.key'){await this.requireProtected();await this.secrets.store(slot,value);await this.requireProtected();if(await this.secrets.get(slot)!==value)throw new Error('Хранилище не подтвердило сохранение');}
  async clear(slot='mango.openai.key'){await this.secrets.delete(slot);}
}
module.exports={SecretStore};
