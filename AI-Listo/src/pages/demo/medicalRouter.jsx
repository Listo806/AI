import React,{createContext,useContext} from 'react';
export const MedicalRouter=createContext(null);
export const useNavigate=()=>useContext(MedicalRouter).navigate;
export const useLocation=()=>useContext(MedicalRouter).location;
export const useParams=()=>useContext(MedicalRouter).params;
export const useSearchParams=()=>[new URLSearchParams(useLocation().search)];
