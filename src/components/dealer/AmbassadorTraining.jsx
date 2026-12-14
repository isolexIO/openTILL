import {authHref} from '@/lib/canonicalAuth';
import React, {useEffect, useRef, useState} from 'react';
import {ArrowRight, ArrowUpRight, BookOpen, Check, CheckCircle2, ChevronLeft, Clock, GraduationCap, ListChecks, Loader2, RotateCcw, Target} from 'lucide-react';
import {AMBASSADOR_COURSE as course} from '../../../shared/ambassador-course';
import {RoleArtwork} from '@/components/recruitment/RecruitHero';
import {trainingRequest, trainingToken} from '@/lib/ambassadorTrainingClient';
import {useAuth} from '@/lib/AuthContext';

const modules=course.modules;
const minutes=modules.reduce((sum,item)=>sum+item.minutes,0);
const panel='rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 dark:bg-gray-900 dark:border-gray-700';
const prose='text-slate-700 dark:text-slate-200 leading-7';
function initialLesson(){const id=new URLSearchParams(window.location.search).get('lesson');return modules.some(item=>item.id===id)?id:modules[0].id;}
function completedFrom(data){return data?.version===course.version&&Array.isArray(data.completed_modules)?[...new Set(data.completed_modules.filter(id=>modules.some(item=>item.id===id)))]:[];}
function localGrade(lesson,answers){const feedback=lesson.questions.map(question=>({question_id:question.id,correct:answers[question.id]===question.answer,explanation:question.explanation}));return {passed:feedback.every(item=>item.correct),feedback};}

export default function AmbassadorTraining({embedded=false,accountId}) {
  const {user}=useAuth();
  const [active,setActive]=useState(initialLesson),[completed,setCompleted]=useState([]),[mode,setMode]=useState('loading');
  const [reload,setReload]=useState(0),[error,setError]=useState(''),[answers,setAnswers]=useState({});
  const [practice,setPractice]=useState(false),[result,setResult]=useState(null),[saving,setSaving]=useState(false);
  const [sessionToken,setSessionToken]=useState(trainingToken);
  const lessonRef=useRef(null),requestSequence=useRef(0),accountSequence=useRef(0);
  const lesson=modules.find(item=>item.id===active)||modules[0],index=modules.indexOf(lesson);
  const percentage=Math.round(completed.length/modules.length*100);
  useEffect(()=>{
    const sync=()=>setSessionToken(trainingToken());
    window.addEventListener('storage',sync);window.addEventListener('focus',sync);
    return ()=>{window.removeEventListener('storage',sync);window.removeEventListener('focus',sync);};
  },[]);
  useEffect(()=>{
    let live=true;accountSequence.current++;setMode('loading');setError('');setCompleted([]);setResult(null);setSaving(false);setAnswers({});setPractice(false);
    trainingRequest(undefined,undefined,sessionToken).then(data=>{
      if(!live)return;
      if(data.success!==true||data.course_id!==course.id||data.version!==course.version)throw Error('The course was updated. Refresh this page to continue.');
      setCompleted(completedFrom(data));setMode('saved');
    }).catch(err=>{
      if(!live)return;
      if(err.code==='TRAINING_SESSION_CHANGED'){setSessionToken(trainingToken());return;}
      if(err.status===401||err.status===403)setMode('preview');
      else {setMode('error');setError('Your saved progress could not be loaded. You can still read every lesson; retry before recording completion.');}
    });
    return ()=>{live=false;requestSequence.current++;accountSequence.current++;};
  },[accountId,user?.id,sessionToken,reload]);
  function selectLesson(id){
    requestSequence.current++;setActive(id);setAnswers({});setPractice(false);setResult(null);setSaving(false);setError('');
    const url=new URL(window.location.href);url.searchParams.set('lesson',id);window.history.replaceState(window.history.state,'',url);
    requestAnimationFrame(()=>lessonRef.current?.scrollIntoView({behavior:'smooth',block:'start'}));
  }
  async function checkLesson(event){
    event.preventDefault();setError('');setResult(null);
    if(!practice||lesson.questions.some(question=>!answers[question.id])){setError('Complete the practice activity and answer each question first.');return;}
    if(trainingToken()!==sessionToken){setSessionToken(trainingToken());setError('Your account changed. Reloading training progress.');return;}
    const sequence=++requestSequence.current,account=accountSequence.current;setSaving(true);
    try{
      if(mode==='saved'){
        const data=await trainingRequest(lesson.id,{version:course.version,answers,practice_complete:true},sessionToken);
        if(account!==accountSequence.current)return;
        if(data.success!==true||typeof data.passed!=='boolean'||!Array.isArray(data.feedback))throw Error('Your result could not be verified. Please retry.');
        if(data.passed&&(data.course_id!==course.id||data.version!==course.version||!completedFrom(data).includes(lesson.id)))throw Error('The course changed. Refresh this page before saving your progress.');
        if(data.passed)setCompleted(previous=>[...new Set([...previous,...completedFrom(data)])]);
        if(sequence!==requestSequence.current)return;
        setResult(data);
      }else if(mode==='preview'){
        const data=localGrade(lesson,answers);setResult(data);if(data.passed)setCompleted(previous=>[...new Set([...previous,lesson.id])]);
      }
    }catch(err){if(sequence===requestSequence.current){if(err.code==='TRAINING_SESSION_CHANGED')setSessionToken(trainingToken());setError(err.status===401?'Your sign-in expired. Sign in again before saving this lesson.':err.message||'Progress could not be saved. Please retry.');}}
    finally{if(sequence===requestSequence.current)setSaving(false);}
  }
  const learningHeading=<>Learn the tools.<br/><span className="text-lime-300">Build better merchant relationships.</span></>;
  return <div className={embedded?'space-y-8':'min-h-screen bg-slate-50 dark:bg-gray-950 pb-16'}>
    <section className={'overflow-hidden bg-[#0b1427] text-white '+(embedded?'rounded-3xl':'border-b border-slate-700')}>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-10 sm:py-14 grid md:grid-cols-[1fr_240px] gap-6 items-center">
        <div>
          <p className="inline-flex items-center gap-2 text-lime-300 text-sm font-bold uppercase tracking-widest"><GraduationCap className="w-5 h-5"/>openTILL Ambassador Academy</p>
          {embedded?<h2 className="text-3xl sm:text-4xl font-black tracking-tight mt-4">{learningHeading}</h2>:<h1 className="text-4xl sm:text-5xl font-black tracking-tight mt-4">{learningHeading}</h1>}
          <p className="text-slate-300 mt-5 max-w-2xl text-lg leading-relaxed">{course.subtitle}</p>
          <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm text-slate-200 mt-6">
            <span className="inline-flex items-center gap-2"><BookOpen className="w-4 h-4 text-lime-300"/>{modules.length} practical modules</span>
            <span className="inline-flex items-center gap-2"><Clock className="w-4 h-4 text-lime-300"/>About {minutes} minutes</span>
            <span className="inline-flex items-center gap-2"><ListChecks className="w-4 h-4 text-lime-300"/>Exercises + knowledge checks</span>
          </div>
          <div className="flex flex-wrap gap-3 mt-7">
            <button type="button" onClick={()=>selectLesson(modules.find(item=>!completed.includes(item.id))?.id||modules[0].id)} className="inline-flex items-center gap-3 bg-lime-300 hover:bg-lime-200 rounded-xl px-5 py-3 font-bold text-slate-950">{completed.length===modules.length?'Review the course':completed.length?'Continue learning':'Start learning'}<ArrowRight className="h-5 w-5"/></button>
            {!embedded&&<a href="/dealerdashboard?tab=training" className="rounded-xl border border-slate-500 hover:bg-white/10 px-5 py-3 font-semibold">Ambassador dashboard</a>}
          </div>
        </div>
        <RoleArtwork role="ambassador" className="w-48 sm:w-60 mx-auto hidden md:block"/>
      </div>
    </section>
    <div className={embedded?'':'max-w-7xl mx-auto px-4 sm:px-8 pt-8'}>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 mb-8 dark:bg-gray-900 dark:border-gray-700">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="font-bold text-gray-950 dark:text-white">{completed.length===modules.length?'Course complete — keep putting it into practice.':'Your learning progress'}</p><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{mode==='saved'?'Saved to your account. Continue on another device after signing in.':mode==='loading'?'Loading your learning record…':mode==='preview'?'Preview mode: you can study and practice. This progress lasts for this visit only.':'Saved progress is temporarily unavailable.'}</p></div>
          <span className="font-bold text-indigo-700 dark:text-indigo-300">{completed.length} / {modules.length} modules</span>
        </div>
        <div role="progressbar" aria-label="Course completion" aria-valuemin={0} aria-valuemax={modules.length} aria-valuenow={completed.length} className="h-2.5 rounded-full bg-slate-100 mt-4 overflow-hidden dark:bg-slate-700"><div className="h-full bg-emerald-500 rounded-full transition-all" style={{width:percentage+'%'}}/></div>
        {mode==='preview'&&<a href={authHref('/login')} className="inline-flex mt-3 items-center gap-1 text-sm font-semibold underline text-indigo-700 dark:text-indigo-300">Sign in as an ambassador to save progress<ArrowUpRight className="w-4 h-4"/></a>}
        {mode==='error'&&<button type="button" onClick={()=>setReload(value=>value+1)} className="inline-flex mt-3 items-center gap-2 text-sm font-semibold underline text-indigo-700 dark:text-indigo-300"><RotateCcw className="w-4 h-4"/>Retry loading progress</button>}
      </div>
      <div className="grid lg:grid-cols-[280px_minmax(0,1fr)] gap-6 lg:gap-8 items-start">
        <nav aria-label="Training modules" className="rounded-2xl border border-slate-200 bg-white p-3 dark:bg-gray-900 dark:border-gray-700">
          <p className="px-3 py-3 text-xs font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">Course outline</p>
          <ol className="space-y-1">{modules.map((item,i)=><li key={item.id}><button type="button" aria-current={active===item.id?'step':undefined} onClick={()=>selectLesson(item.id)} className={'w-full flex items-start gap-3 rounded-xl p-3 text-left transition-colors '+(active===item.id?'bg-indigo-50 text-indigo-950 ring-1 ring-indigo-200 dark:bg-indigo-950 dark:text-indigo-100 dark:ring-indigo-800':'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800')}>
            <span className={'mt-0.5 flex items-center justify-center w-6 h-6 shrink-0 rounded-full text-xs font-bold '+(completed.includes(item.id)?'bg-emerald-100 text-emerald-800':'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-100')}>{completed.includes(item.id)?<Check className="w-4 h-4"/>:String(i+1).padStart(2,'0')}</span>
            <span className="min-w-0"><span className="block text-sm font-semibold leading-5">{item.title}</span><span className="block mt-1 text-xs opacity-75">{item.minutes} min{completed.includes(item.id)?' · Completed':''}</span></span>
          </button></li>)}</ol>
        </nav>
        <article ref={lessonRef} className="min-w-0 scroll-mt-32 space-y-6" aria-labelledby="academy-lesson-title">
          <header className={panel}>
            <p className="text-sm font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-widest">Module {index+1} of {modules.length} · {lesson.minutes} minutes</p>
            <h2 id="academy-lesson-title" className="text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white mt-3">{lesson.title}</h2>
            <p className="text-slate-600 dark:text-slate-300 leading-7 mt-3">{lesson.summary}</p>
            <ul className="mt-5 space-y-2">{lesson.objectives.map(objective=><li key={objective} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200"><Target className="w-4 h-4 shrink-0 mt-0.5 text-indigo-600 dark:text-indigo-300"/>{objective}</li>)}</ul>
          </header>
          {lesson.sections.map((section,i)=><section key={lesson.id+'-'+i} className={panel}>
            <h3 className="text-xl font-bold text-slate-950 dark:text-white mb-4">{section.title}</h3>
            {section.paragraphs?.map((paragraph,j)=><p key={j} className={prose+' mt-3'}>{paragraph}</p>)}
            {section.steps?.length>0&&<ol className={'list-decimal pl-6 space-y-3 mt-4 marker:text-indigo-600 marker:font-bold '+prose}>{section.steps.map((step,j)=><li key={j} className="pl-1">{step}</li>)}</ol>}
            {section.bullets?.length>0&&<ul className={'list-disc pl-6 space-y-2 mt-4 marker:text-indigo-600 '+prose}>{section.bullets.map((bullet,j)=><li key={j}>{bullet}</li>)}</ul>}
          </section>)}
          <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 sm:p-8 dark:bg-emerald-950 dark:border-emerald-800">
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-800 dark:text-emerald-200">Put it into practice</p>
            <h3 className="text-xl font-bold text-slate-950 dark:text-white mt-2">{lesson.practice.title}</h3>
            <ol className="list-decimal pl-5 mt-4 space-y-3 text-slate-800 dark:text-slate-100 leading-7">{lesson.practice.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
            <p className="mt-5 text-sm font-semibold text-emerald-900 dark:text-emerald-200">Success looks like: {lesson.practice.success}</p>
            <div className="flex flex-wrap gap-3 mt-5">{lesson.resources.map(resource=><a key={resource.href} href={resource.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-100 dark:bg-emerald-900 dark:text-emerald-100 dark:border-emerald-700">{resource.label}<ArrowUpRight className="w-4 h-4"/><span className="sr-only"> (opens in a new tab)</span></a>)}</div>
          </section>
          <form onSubmit={checkLesson} className={panel}>
            <h3 className="text-xl font-bold text-slate-950 dark:text-white">Knowledge check</h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Answer both questions correctly and complete the practice activity to finish this module. You can retry as often as you need.</p>
            <fieldset disabled={saving} className="mt-6 space-y-7">
              {lesson.questions.map((question,i)=>{
                const feedback=result?.feedback?.find(item=>item.question_id===question.id);
                return <fieldset key={lesson.id+question.id} className="min-w-0">
                  <legend className="font-semibold text-slate-900 dark:text-white mb-3">{i+1}. {question.prompt}</legend>
                  <div className="space-y-2">{question.options.map(option=><label key={option.id} className={'flex items-start gap-3 rounded-xl border p-3 cursor-pointer '+(answers[question.id]===option.id?'border-indigo-500 bg-indigo-50 dark:bg-indigo-950':'border-slate-200 hover:bg-slate-50 dark:border-gray-600 dark:hover:bg-gray-800')}>
                    <input type="radio" name={question.id} value={option.id} checked={answers[question.id]===option.id} onChange={()=>{setAnswers(previous=>({...previous,[question.id]:option.id}));setResult(null);}} className="mt-1 accent-indigo-600 shrink-0" required/>
                    <span className="text-sm leading-6 text-slate-800 dark:text-slate-100">{option.text}</span>
                  </label>)}</div>
                  {feedback&&<p className={'mt-3 text-sm leading-6 '+(feedback.correct?'text-emerald-800 dark:text-emerald-200':'text-amber-900 dark:text-amber-200')}><strong>{feedback.correct?'Correct. ':'Review this. '}</strong>{feedback.explanation}</p>}
                </fieldset>;
              })}
              <label className="flex items-start gap-3 text-sm leading-6 text-slate-800 dark:text-slate-100"><input type="checkbox" checked={practice} onChange={event=>setPractice(event.target.checked)} className="mt-1 accent-indigo-600" required/>I completed this module’s practice activity.</label>
              <button type="submit" disabled={mode==='loading'||mode==='error'||saving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-700 px-5 py-3 font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">{saving?<Loader2 className="w-5 h-5 animate-spin"/>:<CheckCircle2 className="w-5 h-5"/>}{saving?'Saving…':mode==='preview'?'Check my answers':'Check answers & save progress'}</button>
            </fieldset>
            {error&&<p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-300">{error}</p>}
            {result&&<div role="status" className={'mt-5 rounded-xl p-4 text-sm font-semibold '+(result.passed?'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100':'bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100')}>{result.passed?(mode==='saved'?'Module complete. Your progress is saved.':'Module complete for this preview. Sign in to save future progress.'):'Review the feedback above and try again.'}</div>}
          </form>
          <div className="flex flex-wrap justify-between gap-3 pb-3">
            <button type="button" disabled={index===0} onClick={()=>selectLesson(modules[index-1].id)} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 disabled:opacity-40 dark:text-slate-200 dark:border-slate-600"><ChevronLeft className="w-4 h-4"/>Previous module</button>
            {index<modules.length-1&&<button type="button" onClick={()=>selectLesson(modules[index+1].id)} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white dark:bg-indigo-700">Next module<ArrowRight className="w-4 h-4"/></button>}
          </div>
        </article>
      </div>
    </div>
  </div>;
}
