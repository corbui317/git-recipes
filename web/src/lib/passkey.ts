// The browser turns the server's JSON options into a prompt and back (Chrome 129+, Safari 18.4+, Firefox 119+).
export const passkeysOk = () => typeof PublicKeyCredential !== 'undefined' && !!(PublicKeyCredential as any).parseCreationOptionsFromJSON;
export const makePasskey = async (o: unknown) => ((await navigator.credentials.create({ publicKey: (PublicKeyCredential as any).parseCreationOptionsFromJSON(o) })) as any).toJSON();
export const getPasskey = async (o: unknown) => ((await navigator.credentials.get({ publicKey: (PublicKeyCredential as any).parseRequestOptionsFromJSON(o) })) as any).toJSON();
export const prompted = (e: any): Error => (e?.name === 'NotAllowedError' ? new Error('The passkey prompt was cancelled or timed out.') : e);
