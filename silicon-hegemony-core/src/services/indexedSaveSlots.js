const DATABASE_NAME = 'silicon-hegemony-saves';
const STORE_NAME = 'slots';

let databasePromise;

function openSaveDatabase(readLegacySlots) {
    if (databasePromise) return databasePromise;
    databasePromise = new Promise((resolve, reject) => {
        const request = window.indexedDB.open(DATABASE_NAME, 1);
        request.onupgradeneeded = () => {
            const store = request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
            for (const slot of Object.values(readLegacySlots())) {
                if (slot.payload) store.put(slot);
            }
        };
        request.onsuccess = () => {
            const database = request.result;
            database.onversionchange = () => {
                database.close();
                databasePromise = undefined;
            };
            database.onclose = () => { databasePromise = undefined; };
            resolve(database);
        };
        request.onerror = () => reject(request.error);
    }).catch((error) => {
        databasePromise = undefined;
        throw error;
    });
    return databasePromise;
}

export async function accessIndexedSaveSlots(readLegacySlots, mode, run) {
    const database = await openSaveDatabase(readLegacySlots);
    return new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, mode);
        let result;
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(transaction.error ?? new Error('存档事务已中止。'));
        run(transaction.objectStore(STORE_NAME), (value) => { result = value; });
    });
}
