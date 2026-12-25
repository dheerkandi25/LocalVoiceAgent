// Explicit saves only. A single IndexedDB transaction stores the recording
// together with its transcript and settings, never the conversation.
let connection;
const table='profiles';

function database() {
  if (!connection) connection=new Promise((resolve,reject)=>{
    const open=indexedDB.open('timbre-studio',1);
    open.onupgradeneeded=()=>{
      const store=open.result.createObjectStore(table,{keyPath:'id'});
      store.createIndex('nameKey','nameKey',{unique:true});
    };
    open.onsuccess=()=>{
      open.result.onversionchange=()=>{open.result.close();connection=null;};
      resolve(open.result);
    };
    open.onerror=()=>reject(open.error);
  });
  return connection;
}

async function transaction(mode,action) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(table,mode);
    const request=action(tx.objectStore(table));
    tx.oncomplete=()=>resolve(request.result);
    tx.onabort=()=>reject(Error(tx.error?.name==='ConstraintError'?
      'A voice already uses that name. Try another name.':
      'Could not access saved voices. Check this browser’s storage settings.'));
  });
}

export function listProfiles() {
  // Enumerate names and IDs without loading every saved recording.
  const entries=[];
  return transaction('readonly',store=>{
    const req=store.index('nameKey').openCursor();
    req.onsuccess=()=>{
      const cursor=req.result;
      if(!cursor) return;
      entries.push({id:cursor.primaryKey,name:cursor.value.name});
      cursor.continue();
    };
    return req;
  }).then(()=>entries);
}

export const readProfile = id=>transaction('readonly',store=>store.get(id));
export const deleteProfile = id=>transaction('readwrite',store=>store.delete(id));

export function saveProfile({id,name,role,traits,behavior,prompt,transcript,wave,consent}) {
  if(!name.trim() || !consent || !transcript.trim() || !wave?.size)
    throw Error('Add a name, recording, transcript and permission before saving.');
  return transaction('readwrite',store=>store.put({
    id:id || crypto.randomUUID(), name, nameKey:name.toLowerCase(), role, traits, behavior, prompt,
    transcript, wave, consent:true
  }));
}
