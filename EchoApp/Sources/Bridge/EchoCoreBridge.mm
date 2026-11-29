#import "EchoCoreBridge.h"
#include "echo/EchoEngine.h"
#include <os/lock.h>
#include <memory>

@implementation ECSnapshot
@end

@implementation ECEchoEngine {
    std::unique_ptr<echo::EchoEngine> _engine;
    echo::Config _cfg;
    os_unfair_lock _lock;   // guards processInput vs snapshot (never taken on the render thread)
}

- (instancetype)initWithSampleRate:(double)sampleRate lowBandTop:(BOOL)lowBandTop {
    if ((self = [super init])) {
        _lock = OS_UNFAIR_LOCK_INIT;
        _cfg.sampleRate = sampleRate;
        if (lowBandTop) _cfg.f1 = 20500.0;          // phones whose speaker rolls off early
        if (sampleRate < 46000.0) { _cfg.f0 = 17000.0; _cfg.f1 = std::min(_cfg.f1, sampleRate * 0.45); }
        _engine = std::make_unique<echo::EchoEngine>();
        _engine->prepare(_cfg);
    }
    return self;
}

- (double)sampleRate { return _cfg.sampleRate; }
- (double)maxRange { return _cfg.navMaxRange; }

- (void)renderOutput:(float *)buffer count:(int)count { _engine->renderOutput(buffer, count); }

- (void)processInput:(const float *)buffer count:(int)count {
    os_unfair_lock_lock(&_lock);
    _engine->processInput(buffer, count);
    os_unfair_lock_unlock(&_lock);
}

- (void)setMotionRotation:(double)rotationRate userAccel:(double)accelG { _engine->setMotion(rotationRate, accelG); }
- (void)setAliveMode:(BOOL)on { os_unfair_lock_lock(&_lock); _engine->setAliveMode(on); os_unfair_lock_unlock(&_lock); }
- (void)setTransmitting:(BOOL)on { _engine->setTransmitting(on); }
- (void)setOutputLevel:(float)level { _engine->setOutputLevel(level); }
- (void)recalibrate { os_unfair_lock_lock(&_lock); _engine->recalibrate(); os_unfair_lock_unlock(&_lock); }

- (ECSnapshot *)snapshot {
    ECSnapshot *s = [ECSnapshot new];
    os_unfair_lock_lock(&_lock);
    const echo::EchoSnapshot e = _engine->latest();
    const auto &mags = _engine->rangeProcessor().getMagnitudes();
    NSData *magData = [NSData dataWithBytes:mags.data() length:mags.size() * sizeof(float)];
    os_unfair_lock_unlock(&_lock);

    s.quality = (ECQuality)e.quality;
    s.nearestValid = e.nearest.valid;
    s.nearestRange = e.nearest.rangeM;
    s.nearestStrengthDb = e.nearest.strength;
    s.aliveState = (ECAliveState)e.alive.state;
    s.aliveConfidence = e.alive.confidence;
    s.aliveRange = e.alive.rangeM;
    s.breathsPerMinute = e.alive.breathPerMin;
    s.periodCv = e.alive.periodCv;
    s.motionRmsMm = e.alive.motionRmsMm;
    s.concentration = e.alive.concentration;
    s.aliveHeld = e.alive.held;
    s.smallBody = e.alive.smallBody;
    s.deviceStill = e.deviceStill;
    s.frames = e.frames;
    s.chirpOffset = e.offset;
    s.directPathPeak = e.directPathPeak;
    s.rangePerBin = _cfg.rangePerBin();
    NSMutableArray<NSNumber *> *ranges = [NSMutableArray arrayWithCapacity:4];
    for (int i = 0; i < e.numEchoes; ++i) [ranges addObject:@(e.echoes[i].rangeM)];
    s.echoRanges = ranges;
    s.heartLike = e.alive.heartLike;
    s.heartPerMinute = e.alive.heartPerMin;
    s.heartScore = e.alive.heartSnr;
    s.magnitudes = magData;
    return s;
}

- (NSDictionary<NSString *, id> *)configDictionary {
    return @{ @"sampleRate": @(_cfg.sampleRate), @"f0": @(_cfg.f0), @"f1": @(_cfg.f1),
              @"chirpLength": @(_cfg.chirpLength), @"edgeTaper": @(_cfg.edgeTaper),
              @"outputLevel": @(_cfg.outputLevel), @"rangePerBin": @(_cfg.rangePerBin()) };
}

@end
