import { useEffect, useRef, useState } from "react";
import { Check, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../context/AuthContext";
import { getProfile, updateProfile } from "../../api/userApi";
import AccountAvatar from "./AccountAvatar";
import { accountRoleLabel } from "./accountIdentity";
import "./account-reference.css";

const fields = u => ({name:u?.name ?? "", phone:u?.phone ?? "", jobTitle:u?.jobTitle ?? "", avatarUrl:u?.avatarUrl ?? null});
async function resizePhoto(file) {
  if (!/^image\/(jpeg|png|webp|gif|bmp)$/i.test(file.type) || file.size > 5 * 1024 * 1024) throw new Error("Choose a JPG, PNG, WebP, GIF or BMP image up to 5 MB.");
  const url=URL.createObjectURL(file);
  try {
    const img=new Image();
    await new Promise((resolve,reject)=>{img.onload=resolve; img.onerror=()=>reject(new Error("Could not read this image.")); img.src=url;});
    const side=Math.min(img.naturalWidth,img.naturalHeight);
    if(!side || img.naturalWidth*img.naturalHeight>50000000) throw new Error("Choose a smaller image.");
    const canvas=document.createElement("canvas"); canvas.width=canvas.height=384;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#ffffff";ctx.fillRect(0,0,384,384);
    ctx.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,384,384);
    let photo=canvas.toDataURL("image/jpeg",0.85);
    if(photo.length>262144) photo=canvas.toDataURL("image/jpeg",0.65);
    if(photo.length>262144) throw new Error("Choose a smaller image.");
    return photo;
  } finally { URL.revokeObjectURL(url); }
}

function ProfileForm({user,refreshUser}) {
  const {t}=useTranslation();
  const [profile,setProfile]=useState(null), [draft,setDraft]=useState(fields(null));
  const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[processing,setProcessing]=useState(false);
  const [error,setError]=useState(""),[success,setSuccess]=useState(false),[attempt,setAttempt]=useState(0);
  const fileRef=useRef(null), alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    let live=true;
    setLoading(true);setError("");
    getProfile().then(p=>{if(!live)return;if(String(p?.id)!==String(user.id))throw new Error("Could not verify the signed-in profile.");
      setProfile(p);setDraft(fields(p));
    }).catch(e=>{if(live)setError(e.message||t("common.error"));}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[user.id,attempt,t]);
  const original=fields(profile);
  const dirty=!!profile && Object.keys(original).some(k=>original[k]!==draft[k]);
  const change=(key,value)=>{setDraft(d=>({...d,[key]:value}));setSuccess(false);setError("");};
  async function onPhoto(e) {
    const file=e.target.files?.[0];e.target.value="";
    if(!file)return;
    setProcessing(true);setError("");setSuccess(false);
    try {const image=await resizePhoto(file);if(alive.current)change("avatarUrl",image);}
    catch(e){if(alive.current)setError(e.message);}
    finally{if(alive.current)setProcessing(false);}
  }
  async function save(e) {
    e.preventDefault(); if(!dirty||saving||processing)return;
    setSaving(true);setSuccess(false);setError("");
    try{
      const updates={name:draft.name.trim()||null,phone:draft.phone.trim()||null,jobTitle:draft.jobTitle.trim()||null};
      if(draft.avatarUrl!==original.avatarUrl)updates.avatarUrl=draft.avatarUrl;
      const result=await updateProfile(updates);
      if(!alive.current)return;
      if(String(result?.id)!==String(user.id))throw new Error("Could not verify the saved profile.");
      const merged={...profile,...result};setProfile(merged);setDraft(fields(merged));setSuccess(true);
      await refreshUser();
    }catch(e){if(alive.current)setError(e.message||t("common.error"));}
    finally{if(alive.current)setSaving(false);}
  }
  const label=k=>t("account.profile."+k);
  return <div className="crm-account-reference">
    <h1>{label("title")}</h1>
    {error&&<div className="car-message car-error" role="alert">{error}</div>}
    {success&&<div className="car-message car-success" role="status">{label("changesSaved")}</div>}
    {loading?<div className="car-card car-muted" role="status">{t("common.loading")}</div>:!profile?<button className="car-button car-outline" onClick={()=>setAttempt(n=>n+1)}>Retry</button>:
    <form className="car-card" onSubmit={save}>
      <div className="car-profile-top">
        <div className="car-profile-avatar"><AccountAvatar user={{...profile,...draft}}/><button className="car-pencil" type="button" aria-label={label("editAvatar")} onClick={()=>fileRef.current?.click()} disabled={saving||processing}><Pencil size={15}/></button></div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp" hidden onChange={onPhoto}/>
        <button type="button" className="car-link" disabled={saving||processing} onClick={()=>fileRef.current?.click()}>{processing?"Processing…":t("account.profile.changePhoto",{defaultValue:"Change photo"})}</button>
        {accountRoleLabel(profile)&&<><span className="car-vline" aria-hidden="true"/><span className="car-badge car-good">{accountRoleLabel(profile)}</span></>}
      </div>
      <div className="car-fields">
        <label>{label("fullName")}<input value={draft.name} maxLength={255} onChange={e=>change("name",e.target.value)} placeholder={label("enterFullName")} disabled={saving}/></label>
        <label>{label("emailAddress")}<span className="car-email"><input type="email" value={profile.email||""} readOnly/>{profile.emailVerifiedAt&&<span className="car-badge car-good">{label("verified")} <Check size={14}/></span>}</span></label>
        <label>{label("phoneNumber")}<input type="tel" value={draft.phone} maxLength={50} onChange={e=>change("phone",e.target.value)} placeholder={label("enterPhoneNumber")} disabled={saving}/></label>
        <label>{label("jobTitle")}<input value={draft.jobTitle} maxLength={100} onChange={e=>change("jobTitle",e.target.value)} placeholder={label("enterJobTitle")} disabled={saving}/></label>
      </div>
      <div className="car-actions"><button className="car-button" type="submit" disabled={!dirty||saving||processing}>{saving?label("saving"):label("saveChanges")}</button></div>
    </form>}
  </div>;
}
export default function Profile(){const {user,refreshUser}=useAuth();return user?.id?<ProfileForm key={user.id} user={user} refreshUser={refreshUser}/>:null;}
