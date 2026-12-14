import { createRouter, createWebHistory } from 'vue-router'
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'
import HomeView from '@/views/HomeView.vue'
const router=createRouter({history:createWebHistory(),routes:[
 {path:'/',component:HomeView},
 {path:'/calendar',component:()=>import('@/views/CalendarView.vue')},
 // The week's phân công list was merged into Lịch
 {path:'/tasks',redirect:'/calendar'},
 {path:'/ai',component:()=>import('@/views/AIView.vue'),meta:{fill:true}},
 {path:'/reminders',component:()=>import('@/views/RemindersView.vue')},
 {path:'/profile',component:()=>import('@/views/ProfileView.vue')},
 {path:'/reading-config',component:()=>import('@/views/ReadingConfigView.vue')},
 {path:'/branch-times',component:()=>import('@/views/BranchTimeConfigView.vue')},
 {path:'/create-admin',component:()=>import('@/views/CreateAdminView.vue')},
 {path:'/people',component:()=>import('@/views/PeopleView.vue')},
 // Old addresses (links in notifications, bookmarks) land on the matching tab of the merged pages
 {path:'/stats',redirect:to=>({path:'/reports',query:{...to.query,tab:'phan-cong'}})},
 {path:'/kpi',redirect:to=>({path:'/reports',query:{...to.query,tab:'sieng-nang'}})},
 {path:'/events',redirect:to=>({path:'/attendance',query:{...to.query,tab:'cong-tac'}})},
 {path:'/reports',component:()=>import('@/views/ReportsView.vue')},
 {path:'/attendance',component:()=>import('@/views/AttendanceHubView.vue'),beforeEnter:to=>to.query.tab==='phan-cong'?'/attendance/schedules':true},
 {path:'/attendance/schedules',component:()=>import('@/views/AttendanceView.vue')},
 {path:'/checkin',component:()=>import('@/views/CheckinView.vue')},
 {path:'/guide',component:()=>import('@/views/GuideView.vue')},
 {path:'/meetings',component:()=>import('@/views/MeetingsView.vue')},
 {path:'/breakfast',component:()=>import('@/views/BreakfastView.vue')},
 {path:'/login',component:()=>import('@/views/LoginView.vue'),meta:{hideNav:true}},
]})
// Offline, an expired token can't be refreshed and getSession reports no session; that is not a sign-out, so stay in the app
router.beforeEach(async(to:any)=>{if(!isSupabaseConfigured)return true;const {data:{session},error}=await supabase!.auth.getSession();if(!session&&error&&isAuthRetryableFetchError(error))return to.path==='/login'?'/':true;if(!session&&to.path!='/login')return'/login';if(session&&to.path==='/login')return'/';return true})
export default router
