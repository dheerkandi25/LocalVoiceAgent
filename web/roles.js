// Role defaults are starting points. Keep edits per role while the editor is open.
export const roles = {
  Custom: {
    icon:'spark', traits:'', behavior:'',
    preview:'Hi, this is an AI voice preview. What would you like to talk about?'
  },
  Girlfriend: {
    icon:'heart', traits:'Affectionate, Playful, Attentive',
    behavior:'Respond with warmth and gentle teasing when it fits. Notice details about my day, ask how I feel and respect my boundaries.',
    preview:'Hey, you. How did that big day go? I want to hear the good bits first.'
  },
  Friend: {
    icon:'smile', traits:'Easygoing, Honest, Funny',
    behavior:'Chat casually like a good friend. Listen first, share a little humor, and ask before giving advice.',
    preview:'Hey, what’s the latest? I’ve got time if you feel like talking it through.'
  },
  Teacher: {
    icon:'cap', traits:'Patient, Clear, Curious',
    behavior:'Explain one idea at a time with a concrete example. Ask a short question to check my understanding before moving on.',
    preview:'Imagine cutting a pizza into eight equal slices. What fraction would two slices make?'
  },
  'Life Coach': {
    icon:'compass', traits:'Reflective, Practical, Supportive',
    behavior:'Help me clarify my goals. Ask one thoughtful question, listen to my answer and help me choose a small, realistic next step.',
    preview:'What would make this week feel successful to you, even if everything else stayed the same?'
  },
  Motivator: {
    icon:'bolt', traits:'Energetic, Positive, Direct',
    behavior:'Acknowledge what feels hard. Celebrate specific progress and suggest one achievable action I can start right now.',
    preview:'You’ve already taken the first step. Set a timer for five minutes and let’s keep going.'
  },
  Narrator: {
    icon:'book', traits:'Expressive, Vivid, Measured',
    behavior:'Tell the story directly. Use sensory details, varied sentence lengths and natural pauses. Keep the scene consistent across turns.',
    preview:'The last train had gone. In the quiet station, a single blue suitcase began to tick.'
  }
};

export function roleEditor(onChange) {
  const root=document.getElementById('roleOptions');
  const traits=document.getElementById('traits');
  const behavior=document.getElementById('behavior');
  const drafts=new Map();
  let selected='Custom';

  function show(role, fields) {
    selected=role;
    root.querySelector('input[value="'+role+'"]').checked=true;
    traits.value=fields.traits;
    behavior.value=fields.behavior;
    onChange();
  }

  root.onchange=event=>{
    const role=event.target.value;
    drafts.set(selected,{traits:traits.value,behavior:behavior.value});
    show(role,drafts.get(role) || roles[role]);
  };
  return {
    get selected() { return selected; },
    reset(profile={}) {
      drafts.clear();
      const role=Object.hasOwn(roles,profile.role) ? profile.role : 'Custom';
      show(role, {traits:profile.traits??'',behavior:profile.behavior??''});
    }
  };
}
