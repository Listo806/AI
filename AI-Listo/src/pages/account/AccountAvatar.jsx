import { useState } from "react";
import { accountInitials, accountPhoto } from "./accountIdentity";

export default function AccountAvatar({ user }) {
  const src = accountPhoto(user);
  const [failed, setFailed] = useState("");
  if (!src || failed === src) return accountInitials(user);
  return <img src={src} alt="" onError={()=>setFailed(src)} style={{display:"block",width:"100%",height:"100%",objectFit:"cover",borderRadius:"50%"}} />;
}
