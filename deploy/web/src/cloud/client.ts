import {createClient} from '@supabase/supabase-js';
// Publishable key only. Access to rows is controlled by auth and owner RLS.
export const cloudUrl='https://bcfyarjruesiayceangf.supabase.co';
export const cloudKey='sb_publishable_KT4NbQ-Dl2CWTIw32AgmwA_yXul3jOg';
export function createCloudClient(){return createClient(cloudUrl,cloudKey);}
