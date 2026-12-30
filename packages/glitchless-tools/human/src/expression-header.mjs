import { editorExpressions, photoExpressions } from './expressions.mjs'

// Generate Unreal bindings from the exact same coefficient tables.
export function expressionHeader() {
  const emit = table => {
    const rows = new Map()
    for (const [key, terms] of Object.entries(table))
      for (const [name,k] of Object.entries(terms)) {
        if (!rows.has(name)) rows.set(name,[])
        rows.get(name).push('Get(TEXT("'+key+'"))*'+k.toFixed(4)+'f')
      }
    return Array.from(rows,([name,terms])=>{
      const lid = ['Squint','EyesWide'].includes(name) ? 'Blink'
        : /^(eyeSquint|eyeWide)/.test(name) ? 'eyeBlink'+name.match(/Left|Right/)[0] : ''
      const gain = lid ? '*(1.f-'+weight(rows.get(lid))+')' : ''
      return '        Face->SetMorphTarget(TEXT("'+name+'"), '+weight(terms)+gain+');'
    }).join('\n')
  }
  const weight = terms => 'FMath::Clamp('+terms.join('+')+',0.f,1.f)'
  return `// Humanoit expression binds. MIT. See Portrait-NOTICE.txt
#pragma once
#include "CoreMinimal.h"
#include "Components/SkeletalMeshComponent.h"
#include "Camera/CameraComponent.h"

// Opt in on a perspective portrait camera. Pass the render viewport, not
// the window bounds, and recompute after changing aspect or lens zoom.
inline bool MatchHumanPortraitCamera(UCameraComponent* Camera, float VerticalDegrees, FIntPoint Viewport)
{
    if (!Camera || Camera->ProjectionMode != ECameraProjectionMode::Perspective ||
        Viewport.X <= 0 || Viewport.Y <= 0 || !FMath::IsFinite(VerticalDegrees) ||
        VerticalDegrees <= 0.f || VerticalDegrees >= 179.f) return false;
    const float Aspect = float(Viewport.X) / float(Viewport.Y);
    const float X = FMath::Tan(FMath::DegreesToRadians(VerticalDegrees * .5f)) * Aspect;
    Camera->SetConstraintAspectRatio(false);
    Camera->SetAspectRatio(Aspect);
    Camera->bOverrideAspectRatioAxisConstraint = true;
    Camera->SetAspectRatioAxisConstraint(EAspectRatioAxisConstraint::AspectRatio_MaintainXFOV);
    Camera->SetFieldOfView(2.f * FMath::RadiansToDegrees(FMath::Atan(X)));
    return true;
}

inline void ApplyHumanExpressions(USkeletalMeshComponent* Face, const TMap<FString,float>& Signals, bool Photo)
{
    if(!Face)return;
    const auto Get=[&Signals](const TCHAR* Name){
        const float V=Signals.FindRef(Name);
        return FMath::IsFinite(V)?FMath::Clamp(V,0.f,1.f):0.f;
    };
    if(Photo){
${emit(photoExpressions)}
    }else{
${emit(editorExpressions)}
    }
}
`
}
