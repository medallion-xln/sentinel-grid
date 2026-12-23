<?php
declare(strict_types=1);

namespace SentinelGrid\Portable;

// PHP 8+, 64-bit integers. No I/O, framework, external service or autoloader.
final class Experts
{
    private const REVISION = 'UNTRAINED';
    private const TREES = /*fit*/[];
    private const KINDS = ['HOLD','RESTORE','REINFORCE','PROTECT','BYPASS'];
    private const LINKS = ['depends','supports','inhibits','substitutes','protects','conflicts','amplifies'];

    private static function valid(bool $ok): void {
        if (!$ok) throw new \InvalidArgumentException('Invalid portable relational review');
    }
    private static function id($v): bool {
        return is_string($v) && strlen($v) > 0 && strlen($v) <= 256;
    }
    private static function number($v, int $max = 10000000): bool {
        return is_int($v) && $v >= 0 && $v <= $max;
    }
    private static function listing($v, int $min, int $max): bool {
        return is_array($v) && count($v) >= $min && count($v) <= $max && array_values($v) === $v;
    }
    private static function ready(array $e): bool {
        return $e['availability'] >= 600000 && $e['baseCapacity'] >= $e['demand'];
    }
    private static function risk(array $e): int {
        return intdiv($e['risk'] * $e['protectionNeed'], 1000000);
    }
    private static function features(array $request): array {
        $entities = $request['world']['entities'] ?? null;
        $relations = $request['world']['relations'] ?? null;
        $actions = $request['legalActions'] ?? null;
        self::valid(PHP_INT_SIZE >= 8 && self::id($request['observationId'] ?? null) &&
            self::number($request['sequence'] ?? null, 9007199254740991) &&
            self::listing($entities,1,64) && self::listing($relations,0,256) && self::listing($actions,1,64));
        $byId = [];
        foreach ($entities as $e) {
            self::valid(self::id($e['entityId'] ?? null) && !isset($byId[$e['entityId']]));
            foreach (['objectiveValue','demand','baseCapacity','availability','risk','protectionNeed','restorationCost'] as $key)
                self::valid(self::number($e[$key] ?? null));
            $byId[$e['entityId']] = $e;
        }
        foreach ($relations as $r) {
            self::valid(in_array($r['kind'] ?? null,self::LINKS,true) &&
                self::id($r['from'] ?? null) && self::id($r['to'] ?? null) && isset($byId[$r['from']], $byId[$r['to']]) &&
                is_int($r['weight'] ?? null) && abs($r['weight']) <= 10000000 &&
                (!isset($r['replaces']) || (self::id($r['replaces']) && isset($byId[$r['replaces']]))));
        }
        $rows = $seen = [];
        foreach ($actions as $a) {
            $k = array_search($a['kind'] ?? null,self::KINDS,true);
            self::valid($k !== false && self::id($a['actionId'] ?? null) && !isset($seen[$a['actionId']]) &&
                self::number($a['reinforceAmount'] ?? null) && array_key_exists('targetEntityId',$a) &&
                ($k === 0 ? $a['targetEntityId'] === null :
                    self::id($a['targetEntityId']) && isset($byId[$a['targetEntityId']])));
            $seen[$a['actionId']] = true;
            if (!$k) { $rows[] = null; continue; }
            $e = $byId[$a['targetEntityId']];
            $blocked = $downstream = $protection = $conflict = $support = $substitutes = 0;
            $protectedNow = false;
            foreach ($relations as $r) {
                $source = $byId[$r['from']];
                $target = $byId[$r['to']];
                if ($r['to'] === $e['entityId'] && $r['kind'] === 'depends' && !self::ready($source)) $blocked++;
                if ($r['to'] === $e['entityId'] && $r['kind'] === 'protects' && self::ready($source)) $protectedNow = true;
                if (($r['replaces'] ?? null) === $e['entityId']) $substitutes++;
                if ($r['from'] !== $e['entityId']) continue;
                if ($r['kind'] === 'depends' && self::ready($target)) $downstream += $target['objectiveValue'];
                if ($r['kind'] === 'protects') $protection += self::risk($target);
                if ($r['kind'] === 'conflicts' && self::ready($target)) $conflict += $r['weight'];
                if ($r['kind'] === 'supports') $support += $r['weight'];
            }
            $cost = $e['restorationCost'];
            $deficit = $e['demand'] - $e['baseCapacity'];
            $activation = !self::ready($e) && !$blocked && (($k === 1 && $deficit <= 0) ||
                ($k === 2 && $e['availability'] >= 600000 && $deficit <= $a['reinforceAmount']));
            $potential = $activation ? $e['objectiveValue'] + $downstream + $protection - $conflict : 0;
            $rows[] = [$k,$cost,$e['objectiveValue'],$deficit,$e['availability'],$blocked,$downstream,$protection,
                $conflict,$support,$substitutes,(int)$activation,$potential-$cost,
                ($k === 3 && !$protectedNow ? self::risk($e) : 0)-$cost];
        }
        self::valid(self::id($request['primeActionId'] ?? null) && isset($seen[$request['primeActionId']]));
        return $rows;
    }
    private static function score(?array $row): int {
        if ($row === null) return 0;
        $sum = 0;
        foreach (self::TREES as $t) {
            while (is_array($t)) $t = $row[$t[0]] <= $t[1] ? $t[2] : $t[3];
            $sum += $t;
        }
        return $sum;
    }
    public static function review(array $request, array $history = []): array {
        self::valid(count(self::TREES) > 0 && self::listing($history,0,128));
        $rows = self::features($request);
        $actions = $request['legalActions'];
        $sequence = $request['sequence'];
        $observationId = $request['observationId'];
        $prime = $request['primeActionId'];
        $scores = array_map([self::class,'score'],$rows);
        $leaders = array_keys($scores,max($scores),true);
        $proposed = count($leaders) === 1 ? $actions[$leaders[0]]['actionId'] : null;
        $comparison = $proposed === null ? 'tie' : ($proposed === $prime ? 'agree' : 'disagree');
        $shape = [0,0,0,0,0];
        foreach ($actions as $a) $shape[array_search($a['kind'],self::KINDS,true)]++;
        foreach (self::KINDS as $kind) {
            $bins = [0,0,0];
            foreach ($actions as $i=>$a)
                if ($a['kind'] === $kind) $bins[1+($scores[$i] <=> 0)]++;
            array_push($shape,...$bins);
        }
        $record = ['revision'=>self::REVISION,'observationId'=>$observationId,'sequence'=>$sequence,
            'shape'=>$shape,'comparison'=>$comparison];
        $prior = [];
        $seen = [$observationId=>true];
        foreach ($history as $r) {
            if (($r['revision'] ?? null) !== self::REVISION || !self::id($r['observationId'] ?? null) ||
                isset($seen[$r['observationId']]) || !self::number($r['sequence'] ?? null,9007199254740991) ||
                $r['sequence'] >= $sequence || !self::listing($r['shape'] ?? null,20,20) ||
                count(array_filter($r['shape'],fn($n) => self::number($n,64))) !== 20 ||
                !in_array($r['comparison'] ?? null,['agree','disagree','tie'],true)) continue;
            $seen[$r['observationId']] = true;
            $distance = array_sum(array_map(fn($a,$b) => abs($a-$b),$shape,$r['shape']));
            $prior[] = ['sequence'=>$r['sequence'],'distance'=>$distance,'comparison'=>$r['comparison']];
        }
        usort($prior,fn($a,$b) => ($a['distance'] <=> $b['distance']) ?: ($b['sequence'] <=> $a['sequence']));
        $neighbors = array_slice($prior,0,3);
        $recurring = array_filter($neighbors,fn($p) => !$p['distance'] && $p['comparison'] === 'disagree');
        $focus = $comparison === 'disagree' ? ($recurring ? 'comparison-and-replay' : 'comparison') : 'replay';
        $reverseRequest = $request;
        $reverseRequest['legalActions'] = array_reverse($actions);
        $orderStable = array_reverse(array_map([self::class,'score'],self::features($reverseRequest))) === $scores;
        $baselineGap = max($scores) - $scores[array_search($prime,array_column($actions,'actionId'),true)];
        $replayExact = $focus === 'comparison' ? null : array_map([self::class,'score'],self::features($request)) === $scores;
        return ['authority'=>'R0','canDispatch'=>false,'canMutateLiveWorld'=>false,'delegated'=>false,
            'selectedActionId'=>$prime,'alexandria'=>['record'=>$record,'neighbors'=>$neighbors],
            'archimedes'=>['scores'=>$scores,'proposedActionId'=>$proposed,'comparison'=>$comparison,'focus'=>$focus],
            'forge'=>['orderStable'=>$orderStable,'baselineGap'=>$baselineGap,'replayExact'=>$replayExact,'checks'=>$focus === 'comparison-and-replay' ? ['comparison','replay'] : [$focus]],
            'picasso'=>['svg'=>self::chart($scores,$comparison,$neighbors)]];
    }
    private static function chart(array $scores, string $comparison, array $neighbors): string {
        $scale = max(1,max(array_map('abs',$scores)));
        $colors = ['agree'=>'#53dfbc','tie'=>'#a3b2c8','disagree'=>'#ffc465'];
        $svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="'.(54+18*count($scores)).
            '"><rect width="100%" height="100%" fill="#101d30"/><text x="14" y="25" fill="'.$colors[$comparison].
            '" font-family="monospace">R0 / '.$comparison.'</text>';
        foreach ($neighbors as $i=>$p)
            $svg .= '<circle cx="'.(250+20*$i).'" cy="20" r="6" fill="'.$colors[$p['comparison']].'"/>';
        $svg .= '<path stroke="#a3b2c8" d="M160 36v'.(18*count($scores)+8).'"/>';
        foreach ($scores as $i=>$s) {
            $svg .= '<text x="6" y="'.(55+18*$i).'" fill="#edf6ff" font-family="monospace">'.($i+1).'</text>';
            $w = intdiv(128*abs($s),$scale);
            $svg .= '<rect x="'.($s < 0 ? 160-$w : 160).'" y="'.(44+18*$i).'" width="'.$w.
                '" height="12" fill="'.($s < 0 ? '#fa947d' : '#53dfbc').'"/>';
        }
        return $svg.'</svg>';
    }
}
