import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name:'HEVRENIX',short_name:'HEVRENIX',lang:'tr',start_url:'/',scope:'/',
    display:'standalone',background_color:'#ffffff',theme_color:'#08756a',
    icons:[{src:'/hevrenix.png',sizes:'512x512',type:'image/png'}],
    shortcuts:[{name:'Stok',url:'/stok'},{name:'Faturalar',url:'/faturalar'}],
  }
}
