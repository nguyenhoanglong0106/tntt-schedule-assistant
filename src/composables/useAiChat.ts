import { ref, watch } from 'vue'
import type { Undo } from '@/services/aiService'

// ctx: what the AI sees for this turn in later requests (e.g. the preview it proposed), when it differs from the bubble text
// undo: ↩️ Hoàn tác under a saved change
// link: a button that opens the page an answer is about
// choices: buttons under the latest AI message while a step-by-step flow (Tạo công tác, Điểm danh nhanh) waits for an answer
export type ChatMessage = { from:'user'|'ai'; text:string; ctx?:string; share?:boolean; at?:number; retry?:string; choices?:string[]; link?:{label:string;to:string}; undo?:Undo }

const KEY='tntt-ai-chat-v1'
const GREETING:ChatMessage={from:'ai',text:'Chào bạn 👋 Hãy nói việc cần phân công, điểm danh nhanh, hỏi về lịch, hoặc nhờ tôi soạn tin nhắn gửi nhóm.'}
const load=():ChatMessage[]=>{try{const raw=sessionStorage.getItem(KEY);if(raw)return JSON.parse(raw)}catch{}return [GREETING]}

// Module-level so the conversation survives switching tabs; sessionStorage so it survives a reload
const messages=ref<ChatMessage[]>(load())
watch(messages,v=>{try{sessionStorage.setItem(KEY,JSON.stringify(v.slice(-40)))}catch{}},{deep:true})

export function useAiChat(){
  const reset=()=>{messages.value=[GREETING]}
  // Turns sent to the server as conversation history (greeting excluded)
  const history=()=>messages.value.slice(1).map(m=>({from:m.from,text:m.ctx??m.text}))
  return {messages,reset,history}
}
