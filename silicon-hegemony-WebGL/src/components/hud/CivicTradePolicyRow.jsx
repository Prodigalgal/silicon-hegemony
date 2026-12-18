import React,{useId,useState} from 'react';
import { Box,Button,Typography } from '@mui/material';
import { useDispatch } from 'react-redux';
import CivicTradeTimeline from './CivicTradeTimeline.jsx';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { describeCivicTradePolicy } from '@silicon-hegemony/core/game/civicTradePolicy.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';

const copy={
    zh:{active_agreement:'贸易红利生效',self_paused:'本方已暂停贸易红利',peer_paused:'对方暂停了贸易红利',
        both_paused:'双方均暂停了贸易红利',lifted:'贸易红利已恢复',expired:'到期自动恢复',
        pause:'暂停贸易红利',resume:'恢复本方贸易红利',limit:'仅影响协议收益，不影响救护或实体调拨。',
        ok:'已更新本方贸易政策。',fail:'贸易政策未更新，请刷新后再试。',ends:n=>` · 剩余 ${n} 模拟秒`},
    en:{active_agreement:'Trade income active',self_paused:'Our faction paused trade income',peer_paused:'The other faction paused trade income',
        both_paused:'Both factions paused trade income',lifted:'Trade income restored',expired:'Trade income resumed on expiry',
        pause:'Pause trade income',resume:'Resume our trade income',limit:'Treaty income only. Relief and cargo are unchanged.',
        ok:'Trade policy updated.',fail:'Trade policy was not updated. Refresh and try again.',ends:n=>` · ${n} simulation s remaining`},
};

export default function CivicTradePolicyRow({state,viewerId,factionId,factionName,controllable,isEn}) {
    const dispatch=useDispatch();
    const id=useId();
    const [busy,setBusy]=useState(false);
    const [result,setResult]=useState('');
    const policy=describeCivicTradePolicy(state,viewerId,factionId,{includeAudit:controllable});
    if (!policy) return null;
    const c=copy[isEn?'en':'zh'];
    const activeAgreement=policy.agreementActive===true;
    const label=policy.selfPaused?c.resume:c.pause;
    const remaining=policy.expiresAtMs==null?null:Math.max(0,Math.ceil((policy.expiresAtMs-(state.simulationTimeMs??0))/1000));

    const run=async () => {
        if (!controllable||!activeAgreement||busy) return;
        setBusy(true);
        setResult('');
        try {
            const response=await dispatch(submitPlayerOperations({factionId:viewerId,actions:[{
                type:ACTION_TYPES.SANDBOX_SET_CIVIC_TRADE,target_faction_id:factionId,
                mode:policy.selfPaused?'resume':'pause',expectedRevision:policy.revision,
            }]}));
            const feedback=response?.payload?.playerOperationFeedback;
            setResult(feedback?.accepted>0?c.ok:(!isEn&&feedback?.rejectedReasons?.[0])||c.fail);
        } catch {
            setResult(c.fail);
        } finally {
            setBusy(false);
        }
    };

    return <Box data-testid="civic-trade-policy" onKeyDown={event=>{
        if (event.key==='Tab' || (event.key===' ' && event.target.closest?.('button,summary'))) event.stopPropagation();
    }} sx={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:.75,mt:.5,maxWidth:'100%'}}>
        <Typography id={id} variant="caption" sx={{flex:'1 1 134px',minWidth:0,overflowWrap:'anywhere'}}>
            {c[policy.reason] ?? (isEn?'No active trade agreement':'当前没有有效贸易协定')}{remaining!=null&&c.ends(remaining)}<br/>{c.limit}
        </Typography>
        {controllable&&activeAgreement&&<Button type="button" size="small" variant="outlined" color={policy.paused?'info':'inherit'}
            aria-label={label+' · '+(factionName||factionId)} aria-describedby={id} aria-disabled={busy}
            onClick={run} sx={{minHeight:28,maxWidth:'100%',textAlign:'left','@media(pointer:coarse)':{minHeight:44}}}>{label}</Button>}
        <Typography component="span" role="status" variant="caption" sx={{width:'100%',minHeight:result?18:0}}>{result}</Typography>
        {controllable && <CivicTradeTimeline policy={policy} viewerId={viewerId} peerId={factionId} factions={state.factions} isEn={isEn} />}
    </Box>;
}
