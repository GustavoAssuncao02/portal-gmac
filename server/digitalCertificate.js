import { createCipheriv, createDecipheriv, createHash, createPrivateKey, randomBytes, X509Certificate } from 'node:crypto'
import forge from 'node-forge'

// The e-CNPJ A1 certificate of each company (.pfx), used to ask the tax authority for the notes issued to it. The file is
// opened once, when it is added: the portal keeps its key and certificates encrypted in the database (AES-256-GCM, with a key
// derived from CERTIFICATE_SECRET or SESSION_SECRET), and neither the file nor its password. node-forge opens the .pfx
// because these files still use an old cipher (RC2) that Node refuses.
const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }) }

export function openCertificate(buffer, password) {
  let store
  try { store = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(buffer).toString('binary'))), false, String(password ?? '')) } catch (error) {
    if (/password|MAC/i.test(error.message)) fail('A senha do certificado não confere.')
    fail('O arquivo não é um certificado digital A1 (.pfx ou .p12).')
  }
  const { pkcs8ShroudedKeyBag, keyBag, certBag } = forge.pki.oids
  const key = [...(store.getBags({ bagType: pkcs8ShroudedKeyBag })[pkcs8ShroudedKeyBag] || []), ...(store.getBags({ bagType: keyBag })[keyBag] || [])].find((bag) => bag.key)?.key
  if (!key) fail('O arquivo não tem a chave do certificado.')
  const keyPem = forge.pki.privateKeyToPem(key), privateKey = createPrivateKey(keyPem)
  const certificates = (store.getBags({ bagType: certBag })[certBag] || []).filter((bag) => bag.cert).map((bag) => forge.pki.certificateToPem(bag.cert)).map((pem) => ({ pem, parsed: new X509Certificate(pem) }))
  const own = certificates.find((item) => item.parsed.checkPrivateKey(privateKey))
  if (!own) fail('O certificado e a chave do arquivo não são do mesmo titular.')
  const fields = Object.fromEntries(own.parsed.subject.split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  // ICP-Brasil: the common name is "RAZAO SOCIAL:CNPJ".
  const [, name, cnpj] = /^(.*):([0-9A-Z]{12}\d{2})$/.exec(String(fields.CN || '').trim()) || []
  if (!cnpj) fail('O certificado não é de uma empresa (e-CNPJ).')
  return {
    cnpj, name: name.trim(), state: String(fields.ST || '').trim().toUpperCase(),
    validFrom: new Date(own.parsed.validFrom).toISOString(), validTo: new Date(own.parsed.validTo).toISOString(),
    keyPem, certificatePem: own.pem, chainPem: certificates.filter((item) => item !== own).map((item) => item.pem).join(''),
  }
}

const secretOf = (env) => {
  const secret = String(env.CERTIFICATE_SECRET || env.SESSION_SECRET || '').trim()
  if (!secret) throw Object.assign(new Error('Configure SESSION_SECRET no servidor antes de guardar um certificado.'), { status: 503 })
  return createHash('sha256').update(`gmac-certificado:${secret}`).digest()
}
export function lockSecret(value, env = process.env) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secretOf(env), iv)
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}
// A certificate saved with another key (the SESSION_SECRET changed, or the database came from another server) cannot be read.
export function unlockSecret(buffer, env = process.env) {
  try {
    const bytes = Buffer.from(buffer), decipher = createDecipheriv('aes-256-gcm', secretOf(env), bytes.subarray(0, 12))
    decipher.setAuthTag(bytes.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'))
  } catch (error) {
    if (error.status) throw error
    throw Object.assign(new Error('O certificado guardado não pode ser lido neste servidor. O certificado precisa ser cadastrado novamente.'), { status: 409 })
  }
}
