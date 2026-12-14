// Independent of the local SQLite implementation; safe to bundle in Functions.
export function telegramClient(botToken,fetchImpl=fetch){
 return async(method,data={})=>{
  if(!botToken)throw Error('Telegram ещё не настроен.');
  let response;try{response=await fetchImpl(`https://api.telegram.org/bot${botToken}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(10000)});}catch{throw Error('Не удалось связаться с Telegram.');}
  let result;try{result=await response.json();}catch{throw Error('Telegram вернул некорректный ответ.');}
  if(!response.ok||!result.ok){const error=new Error(`Ошибка Telegram API (${result.error_code||response.status}).`);error.retryAfter=result.parameters?.retry_after;throw error;}
  return result.result;
 };
}
