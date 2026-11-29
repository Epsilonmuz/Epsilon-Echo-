// Objective-C face of the C++ EchoCore, so Swift can drive it.
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, ECQuality)    { ECQualityCalibrating = 0, ECQualityGood, ECQualityWeak, ECQualityClipping };
typedef NS_ENUM(NSInteger, ECAliveState) { ECAliveOff = 0, ECAliveListening, ECAliveHoldStill, ECAliveNoRhythm,
                                           ECAliveSteadyMachine, ECAliveLikely };

@interface ECSnapshot : NSObject
@property (nonatomic) ECQuality quality;
@property (nonatomic) BOOL   nearestValid;
@property (nonatomic) double nearestRange;      // metres
@property (nonatomic) float  nearestStrengthDb;
@property (nonatomic) ECAliveState aliveState;
@property (nonatomic) double aliveConfidence;
@property (nonatomic) double aliveRange;
@property (nonatomic) double breathsPerMinute;
@property (nonatomic) double periodCv;
@property (nonatomic) double motionRmsMm;
@property (nonatomic) double concentration;
@property (nonatomic) BOOL   aliveHeld;
@property (nonatomic) BOOL   smallBody;
@property (nonatomic) BOOL   deviceStill;
@property (nonatomic) long   frames;
@property (nonatomic) int    chirpOffset;
@property (nonatomic) float  directPathPeak;
@property (nonatomic) double rangePerBin;
@property (nonatomic, copy) NSArray<NSNumber *> *echoRanges;  // up to 4 distinct echoes (m), nearest first
@property (nonatomic) BOOL   heartLike;          // research: stable heartbeat-like rhythm found
@property (nonatomic) double heartPerMinute;
@property (nonatomic) double heartScore;
@property (nonatomic, copy) NSData *magnitudes;  // float32 per range bin (for the echo display)
@end

@interface ECEchoEngine : NSObject
- (instancetype)initWithSampleRate:(double)sampleRate lowBandTop:(BOOL)lowBandTop;
@property (nonatomic, readonly) double sampleRate;
@property (nonatomic, readonly) double maxRange;

- (void)renderOutput:(float *)buffer count:(int)count;     // audio render thread
- (void)processInput:(const float *)buffer count:(int)count; // mic tap thread
- (void)setMotionRotation:(double)rotationRate userAccel:(double)accelG;
- (void)setAliveMode:(BOOL)on;
- (void)setTransmitting:(BOOL)on;
- (void)setOutputLevel:(float)level;
- (void)recalibrate;
- (ECSnapshot *)snapshot;
- (NSDictionary<NSString *, id> *)configDictionary;
@end

NS_ASSUME_NONNULL_END
