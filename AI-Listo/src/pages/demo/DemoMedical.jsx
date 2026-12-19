import React,{useState} from 'react';
import {MedicalRouter} from './medicalRouter';
import Clinic from './clinic-medical/ClinicMedicalWorkspace';
import Patients from './clinic-medical/ClinicPatients';
import Patient from './clinic-medical/ClinicPatientProfile';
import Consultation from './clinic-medical/ClinicalConsultation';
import Aesthetic from './aesthetic-wellness/AestheticWellnessWorkspace';
import Clients from './aesthetic-wellness/AestheticClients';
import Client from './aesthetic-wellness/AestheticClientProfile';
import Consultations from './aesthetic-wellness/AestheticConsultations';
export default function DemoMedical({workspace,onNavigate}){
 const clinic=workspace==='Clinic & Medical',base='/dashboard/'+(clinic?'clinic-medical':'aesthetic-wellness');
 const [url,setUrl]=useState(base),[notice,setNotice]=useState('');
 const location=new URL(url,'https://demo.invalid'), parts=location.pathname.slice(base.length).split('/').filter(Boolean), [section,id]=parts;
 const navigate=(target,options)=>{if(typeof target!=='string'){setUrl(base);return;} if(target===base||target.startsWith(base+'/')||target.startsWith(base+'?')){setNotice('');setUrl(target);return;} const path=target.split('?')[0];const pages={'/dashboard/calendar':'Calendar','/dashboard/whatsapp':'Conversations','/dashboard/ai-cortexa':'AI Agent','/dashboard/pipeline':'Pipeline','/dashboard/leads':'Leads'};const name=pages[path]||(path.startsWith('/dashboard/ai-cortexa-setup')?'Setup':null);if(name)onNavigate(name,{create:target.includes('action=new')||!!options?.state?.aestheticConsultation,client:options?.state?.aestheticConsultation||null});else setNotice('This action is not available in the interactive demo.');};
 const Component=clinic?(section==='patients'?(id?Patient:Patients):section==='consultations'&&id?Consultation:Clinic):(section==='clients'?(id?Client:Clients):section==='consultations'?Consultations:Aesthetic);
 return <MedicalRouter.Provider value={{navigate,location,params:{patientId:id,clientId:id,consultationId:id}}}><div className="demo-medical crm-root">{notice&&<p role="status">{notice}</p>}<Component key={url}/></div></MedicalRouter.Provider>;
}
