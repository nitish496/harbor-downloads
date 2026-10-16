import type { Metadata } from 'next';
import './globals.css';
export const metadata:Metadata={title:'Harbor — Your personal download space',description:'Fetch, organize and play files on your own Mac.'};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>;}
