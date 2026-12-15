import React from 'react';
import {DaysideImagePath} from '@/lib/api.mjs';
export default function SkylineAvatar({src,name}){
 return <img src={src||DaysideImagePath('users/user')} alt={name} onError={event=>{
  const image=event.currentTarget;
  if(image.dataset.fallback){image.style.visibility='hidden';return}
  image.dataset.fallback='true';image.src=DaysideImagePath('users/user');
 }}/>;
}
