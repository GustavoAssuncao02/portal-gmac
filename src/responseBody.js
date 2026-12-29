import { reportClientError } from './clientLog.js'

// The JSON of an answer of the server. An answer accepted (200) whose body does not arrive whole, because the connection was
// cut in the middle, used to be read as an empty object: the screen lost its list and stopped responding (2026-12-29, on a
// phone outside the office). It is an error now, so the screen keeps what it had, says what happened and reads again later.
// `method`: a change may have been saved even without its confirmation, so the notice asks to check before repeating it.
const cutRead = 'A conexão foi interrompida antes de a resposta chegar por completo. Tente novamente.'
const cutWrite = 'A conexão foi interrompida antes da confirmação. Confira se a operação foi concluída antes de repetir.'

export async function readBody(response, method = 'GET') {
  if (response.status === 204) return {}
  try { return await response.json() } catch (error) {
    if (error?.name === 'AbortError') throw error
    // A refusal without a readable reason: who asked shows its own text.
    if (!response.ok) return {}
    let path = ''
    try { path = new URL(response.url).pathname } catch { /* answer without an address */ }
    reportClientError({ level: 'warn', kind: 'conexao', message: `Resposta interrompida: ${path || 'endereço desconhecido'}` })
    throw new Error(String(method).toUpperCase() === 'GET' ? cutRead : cutWrite)
  }
}
