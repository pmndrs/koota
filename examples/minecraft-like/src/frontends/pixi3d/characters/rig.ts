import { type Animation, Container3D, Mesh3D, type Model, Point3D, Quaternion } from 'pixi3d/pixi7';
import { Quaternion as Turn } from 'three';
import { setRotation } from '../rotation';

type Pose = { position: Point3D; rotation: Quaternion };
type Joint = { node: Container3D; rest: Pose; last: Pose };

function readPose({ position, rotationQuaternion }: Container3D): Pose {
  return {
    position: new Point3D(...position.array),
    rotation: new Quaternion(...rotationQuaternion.array),
  };
}

/**
 * Poses the joints of a model. Pixi3D plays clips but does not blend them, so the rig plays one
 * clip at a time and eases into it from the pose it last had.
 */
export class Rig {
  private model: Model;
  private joints: Joint[] = [];
  private clip: Animation | undefined;
  private blend = 1;

  constructor(model: Model) {
    this.model = model;
    const visit = (node: Container3D) => {
      if (node instanceof Mesh3D) return;
      this.joints.push({ node, rest: readPose(node), last: readPose(node) });
      for (const child of node.children) visit(child as Container3D);
    };
    for (const child of model.children) visit(child as Container3D);
  }

  joint(name: string) {
    return this.joints.find(({ node }) => node.name === name)!.node;
  }

  /** Advances a clip by some seconds, or eases back to the rest pose without one. */
  play(name: string | undefined, delta: number, speed = 1) {
    const clip = this.findClip(name);
    if (clip !== this.clip) {
      for (const joint of this.joints) joint.last = readPose(joint.node);
      this.clip = clip;
      this.blend = 0;
      if (clip) {
        clip.position = 0;
        clip.loop = true;
      }
    }

    // A clip only writes the joints it moves, so the others need their rest pose first.
    for (const { node, rest } of this.joints) {
      node.position.copyFrom(rest.position);
      node.rotationQuaternion.copyFrom(rest.rotation);
    }
    clip?.update(delta * speed);

    this.blend = Math.min(this.blend + delta / 0.15, 1);
    if (this.blend === 1) return;
    for (const { node, last } of this.joints) {
      const { position, rotationQuaternion } = node;
      Point3D.lerp(last.position, position, this.blend, position);
      Quaternion.slerp(last.rotation, rotationQuaternion, this.blend, rotationQuaternion);
    }
  }

  /** Turns a joint by a moment of a clip, on top of the pose it has. */
  layer(name: string, joint: string, time: number) {
    const { rotationQuaternion } = this.joint(joint);
    const base = new Turn(...rotationQuaternion.array);
    this.findClip(name)!.position = time;
    setRotation(this.joint(joint), base.multiply(new Turn(...rotationQuaternion.array)));
  }

  private findClip(name: string | undefined) {
    return this.model.animations.find((clip) => clip.name === name);
  }
}
