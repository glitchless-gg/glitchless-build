#pragma once
#include <algorithm>
#include <cmath>

// Standalone C++17. Same axes and units as character-motion.mjs.
// Feed the result to the animation graph. Movement and collision stay in the game.
namespace CharacterMotion
{
struct Profile
{
    double stride=1, cadence=1, armSwing=1, lean=5, bank=8, load=.064;
    double turnRate=7, plant=.92, clearance=.09, maxHurdle=.34;

    bool Valid() const
    {
        return stride>=.75 && stride<=1.25 && cadence>=.75 && cadence<=1.3 &&
            armSwing>=0 && armSwing<=1.6 && lean>=-8 && lean<=18 &&
            bank>=0 && bank<=18 && load>=0 && load<=.13 && turnRate>=2 &&
            turnRate<=14 && plant>=0 && plant<=1 && clearance>=.03 &&
            clearance<=.24 && maxHurdle>=.05 && maxHurdle<=.55;
    }
};
struct Input
{
    double dt, speed, heading, cycle;
    double run=0, air=0, landing=0;
};
struct Pose
{
    double phase=0, yaw=0, turn=0, look=0, speed=0;
    double run=0, air=0, compression=0;
};
class Driver
{
    Profile Current, Goal;
    double Remaining=0, Brake=0;
    bool Started=false;
    Pose State;
public:
    const Profile& Settings() const { return Current; }
    const Pose& Sample() const { return State; }
    double SpeedScale() const { return Current.stride*Current.cadence; }
    bool Tune(Profile Next, double Seconds=.28)
    {
        if (!Next.Valid() || !std::isfinite(Seconds) || Seconds<0) return false;
        Goal=Next;
        Remaining=Seconds;
        if (!Seconds) Current=Goal;
        return true;
    }
    bool Reset(double Heading, double Phase=0)
    {
        if (!std::isfinite(Heading) || !(Phase>=0 && Phase<1)) return false;
        State=Pose{};
        State.yaw=Heading;
        State.phase=Phase;
        Brake=0;
        Started=true;
        return true;
    }
    bool Update(Input I)
    {
        if (!(I.dt>0 && I.speed>=0 && I.cycle>0)) return false;
        for (double V : {I.dt,I.speed,I.heading,I.cycle,I.run,I.air,I.landing})
            if (!std::isfinite(V)) return false;
        if (Remaining>0)
        {
            const double W=std::min(1.,I.dt/Remaining);
            using Params = Profile;
            for (auto K : {&Params::stride,&Params::cadence,&Params::armSwing,
                 &Params::lean,&Params::bank,&Params::load,&Params::turnRate,
                 &Params::plant,&Params::clearance,&Params::maxHurdle})
                Current.*K+=W*(Goal.*K-Current.*K);
            Remaining=std::max(0.,Remaining-I.dt);
        }
        if (!Started) Reset(I.heading);
        const double Diff=I.heading-State.yaw;
        const double D=std::atan2(std::sin(Diff),std::cos(Diff));
        const double Limit=Current.turnRate*I.dt;
        const double Delta=std::clamp(D*(1-std::exp(-I.dt*15)),-Limit,Limit);
        const double Filter=1-std::exp(-I.dt*13);
        State.yaw+=Delta;
        State.look+=(std::clamp(D,-.72,.72)-State.look)*Filter;
        State.turn+=(std::clamp(Delta/I.dt/5,-1.,1.)-State.turn)*Filter;
        Brake+=(std::clamp((State.speed-I.speed)/I.dt/9,0.,1.)-Brake)*Filter;
        State.speed=I.speed;
        State.phase=std::fmod(State.phase+I.speed*I.dt/(I.cycle*Current.stride),1.);
        State.run=std::clamp(I.run,0.,1.);
        State.air=std::clamp(I.air,0.,1.);
        State.compression=std::clamp(.85*std::abs(State.turn)+.6*Brake+I.landing,0.,1.);
        return true;
    }
};
struct Hit { double distance,height,depth,landing; };
struct Plan { double takeoff,contact,distance,apex; };
template<class Sweep>
bool Hurdle(const Profile& P, Hit H, double Speed, double Up, double Down, Sweep Clear, Plan& Out)
{
    Out={};
    for (double V : {H.distance,H.height,H.depth,H.landing,Speed,Up,Down})
        if (!std::isfinite(V)) return false;
    if (!P.Valid() || Speed<=0 || Up<0 || Down<=Up || H.distance<=0 ||
        H.height<=0 || H.height>P.maxHurdle || H.depth<=0 || std::abs(H.landing)>.04) return false;
    const double Reach=Speed*(Down-Up);
    const double Lead=(Up+Down)*Speed*.5-H.depth*.5;
    if (H.depth+.44>Reach || H.distance>Lead ||
        H.distance<Lead-std::min(.19,(Reach-H.depth)*.22)) return false;
    const Plan Candidate{Up,Down,Speed*Down,H.height+P.clearance};
    if (!Clear(Candidate)) return false;
    Out=Candidate;
    return true;
}
}
