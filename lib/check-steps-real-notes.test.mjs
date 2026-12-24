import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNote } from "./check-steps/derivation.ts";

/** Blocks as students write them. Correct ones must stay free of alarms, and
    each block with one slip must get one. */

const S = String.raw;
const CORRECT = {
  "separate facts and systems": [
    S`2x+1=5 \\ 3x=9`,
    S`x+3=7 \\ x+5=6`,
    S`2x+1=5 \\ 2x-3=9`,
    S`x+2=5 \\ 3x=3`,
    S`x+2=5 \\ 4-x=1 \\ 6x=30`,
    S`3x+2=11 \\ 5x-4=21 \\ 7x=14`,
    S`x+1=5 \\ x=4 \\ 3x=9 \\ x=3`,
    S`2x=6 \quad 3x=12`,
    S`x=4 \quad 2x=6`,
    S`y=2x \quad y=x+3`,
    S`x+y=5 \\ x-y=1 \\ 2x=6 \\ x=3 \\ y=2`,
    S`2x+3y=12 \\ 4x-y=10`,
    S`a+b+c=6 \\ a-b=0 \\ c=2`,
    S`y=2x+1 \\ y=-x+4`,
    S`y=x^2 \\ y=2x+3`,
    S`t+4=10 \\ \frac{t}{2}=5`,
    S`2(n+1)=8 \\ 5n=20 \\ n-2=9`,
    S`\frac{x}{3}=2 \\ \frac{x}{4}=5`,
    S`x^2=9 \\ x^2=16`,
    S`x^2-4=0 \\ 2x=10`,
  ],
  algebra: [
    S`y=(x+1)^2-x \\ =x^2+2x+1-x \\ =x^2+x+1`,
    S`3(x-2)=9 \\ 3x-6=9 \\ 3x=15 \\ x=5`,
    S`5x-3=2x+9 \\ 3x=12 \\ x=4`,
    S`\frac{x}{2}+1=4 \\ x+2=8 \\ x=6`,
    S`x^2-5x+6=0 \\ (x-2)(x-3)=0 \\ x=2 \\ x=3`,
    S`x^2+6x+5=0 \\ (x+3)^2-9+5=0 \\ (x+3)^2=4 \\ x=-1`,
    S`x^2+4x=x^2+8 \\ 4x=8 \\ x=2`,
    S`\frac{x^2-9}{x-3} = \frac{(x-3)(x+3)}{x-3} \\ = x+3`,
    S`(a-b)(a+b) = a^2+ab-ab-b^2 \\ = a^2-b^2`,
    S`2^{x+3} = 2^x \cdot 2^3 \\ = 8 \cdot 2^x`,
    S`\frac{1}{x}+\frac{1}{y} = \frac{x+y}{xy}`,
    S`e^{2x}=5 \\ 2x=\ln 5 \\ x=\frac{\ln 5}{2}`,
    S`\sqrt{x+1}=3 \\ x+1=9 \\ x=8`,
  ],
  calculus: [
    S`f(x)=x^3-3x \\ f'(x)=3x^2-3 \\ f''(x)=6x`,
    S`y=x^2e^x \\ y'=2xe^x+x^2e^x \\ =xe^x(2+x)`,
    S`\int_0^2 3x^2\,dx = \left[x^3\right]_0^2 \\ = 8-0 \\ = 8`,
    S`u=x^2+1 \\ du=2x\,dx \\ \int 2x(x^2+1)^3\,dx = \int u^3\,du \\ = \frac{u^4}{4}+C \\ = \frac{(x^2+1)^4}{4}+C`,
    S`\lim_{x\to 0}\frac{\sin 3x}{x} = 3\lim_{x\to 0}\frac{\sin 3x}{3x} \\ = 3`,
    S`\int x\cos x\,dx = x\sin x-\int \sin x\,dx \\ = x\sin x+\cos x+C`,
    S`\frac{d}{dx}\sin x=\cos x \\ \frac{d}{dx}\cos x=-\sin x`,
    S`\sin^2x+\cos^2x=1 \\ 1+\tan^2x=\sec^2x`,
    S`\sin 2x=2\sin x\cos x \\ \cos 2x=1-2\sin^2x`,
    S`3x^2-12=0 \\ x^2=4 \\ x=2 \\ x=-2`,
    S`f(1)=3 \\ f(2)=5`,
    S`\sum_{k=1}^{n}k = \frac{n(n+1)}{2}`,
    S`\frac{dy}{dx}=2xy \\ \frac{1}{y}\,dy=2x\,dx \\ \ln y=x^2+C \\ y=Ae^{x^2}`,
  ],
  mechanics: [
    S`F=ma \\ p=mv`,
    S`v=u+at \\ s=ut+\frac{1}{2}at^2 \\ v^2=u^2+2as`,
    S`mgh=\frac{1}{2}mv^2 \\ gh=\frac{1}{2}v^2 \\ v=\sqrt{2gh}`,
    S`F=ma \\ F=kx`,
    S`E_k=\frac{1}{2}mv^2 \\ =\frac{1}{2}(2)(3)^2 \\ =9`,
    S`T-mg=ma \\ T=m(g+a)`,
    S`T-2g=2a \\ 5g-T=5a \\ 3g=7a \\ a=\frac{3g}{7}`,
    S`u=3 \\ a=2 \\ t=4 \\ v=u+at \\ =3+2(4) \\ =11`,
    S`\frac{GMm}{r^2}=\frac{mv^2}{r} \\ v^2=\frac{GM}{r} \\ v=\sqrt{\frac{GM}{r}}`,
    S`20=5a \\ a=4 \\ 12=3a \\ a=4`,
    S`t=\frac{v-u}{a} \\ =\frac{20-5}{3} \\ =5`,
    S`R=mg\cos\theta \\ F=mg\sin\theta \\ F=\mu R \\ \mu=\tan\theta`,
    S`\omega=\frac{2\pi}{T} \\ v=\omega r \\ =\frac{2\pi r}{T}`,
  ],
  probability: [
    S`P(A)=0.3 \\ P(B)=0.5 \\ P(A\cap B)=0.15`,
    S`P(A\mid B)=\frac{P(A\cap B)}{P(B)} \\ =\frac{0.15}{0.5} \\ =0.3`,
    S`E(X)=np \\ =10\times 0.4 \\ =4`,
    S`\binom{5}{2}=\frac{5!}{2!\,3!} \\ =10`,
    S`p+2p+3p=1 \\ 6p=1 \\ p=\frac{1}{6}`,
    S`P(X=1)=\frac{1}{6} \\ P(X=2)=\frac{1}{3}`,
    S`\sigma^2=E(X^2)-\mu^2 \\ =13-9 \\ =4`,
    S`z=\frac{x-\mu}{\sigma} \\ =\frac{75-70}{5} \\ =1`,
    S`1-q=0.8 \\ 5q=2`,
    S`p+q=1 \\ q=1-p \\ npq=np(1-p)`,
    S`1-(1-p)^2 = 1-(1-2p+p^2) \\ = 2p-p^2`,
    S`\frac{e^{-2}2^3}{3!} = \frac{8e^{-2}}{6} \\ = \frac{4}{3}e^{-2} \\ \approx 0.18`,
  ],
  "linear algebra": [
    S`\det A=ad-bc \\ =3\cdot 4-1\cdot 2 \\ =10`,
    S`(2-\lambda)(3-\lambda)-2=0 \\ \lambda^2-5\lambda+4=0 \\ (\lambda-1)(\lambda-4)=0 \\ \lambda=1 \\ \lambda=4`,
    S`A\mathbf{v}=\lambda\mathbf{v} \\ (A-\lambda I)\mathbf{v}=\mathbf{0}`,
    S`(AB)^T=B^TA^T \\ (AB)^{-1}=B^{-1}A^{-1}`,
    S`\begin{pmatrix}1&2\\3&4\end{pmatrix}\begin{pmatrix}1\\0\end{pmatrix}=\begin{pmatrix}1\\3\end{pmatrix}`,
    S`x_1+2x_2=5 \\ 3x_1-x_2=1 \\ 7x_1=7 \\ x_1=1 \\ x_2=2`,
    S`c_1+c_2=0 \\ c_1-c_2=0 \\ c_1=0 \\ c_2=0`,
    S`\vec{a}\cdot\vec{b}=1\cdot 4+2\cdot 5 \\ =14`,
    S`\|v\|=\sqrt{3^2+4^2} \\ =\sqrt{25} \\ =5`,
    S`2k-6=0 \\ 4k=8`,
    S`\cos\theta=\frac{a\cdot b}{|a||b|} \\ =\frac{1}{2}`,
  ],
};
/** Each has one slip. */
const SLIPS = [
  S`y=(x+1)^2-x \\ =x^2+2x+1-x \\ =x^2+x+5`,
  S`2x+1=5 \\ 2x=6 \\ x=3`,
  S`2x+1=5 \\ 2x=4 \\ x=3`,
  S`5x-3=2x+9 \\ 3x=6 \\ x=2`,
  S`5x-3=2x+9 \\ 7x=12`,
  S`3(x-2)=9 \\ 3x-2=9`,
  S`3(x-2)=9 \\ 3x-6=9 \\ 3x=3`,
  S`4x=8+4 \\ 4x=14`,
  S`2x+1=5 \\ \Rightarrow 3x=9`,
  S`4x+8=20 \\ x+4=5 \quad \text{(divide by 4)}`,
  S`x+7=3 \\ x=4`,
  S`2t+3t=20 \\ 6t=20`,
  S`x^2-5x+6=0 \\ x=2 \\ x=4`,
  S`y=(a+b)^2 \\ =a^2+b^2`,
  S`y=(x-3)^2 \\ =x^2-6x-9`,
  S`z=\frac{1}{x}+\frac{1}{y} \\ =\frac{2}{x+y}`,
  S`y=-(2x-5) \\ =-2x-5`,
  S`y=e^{x}e^{2x} \\ =e^{2x^2}`,
  S`y=\frac{x+6}{2} \\ =x+3`,
  S`y=(2x)^3 \\ =2x^3`,
  S`v=3+2(4) \\ =3+8 \\ =12`,
  S`p+2p+3p=1 \\ 5p=1`,
  S`w=1-(1-p)^2 \\ =1-(1-2p+p^2) \\ =-2p-p^2`,
  S`(2-\lambda)(3-\lambda)-2=0 \\ \lambda=1 \\ \lambda=5`,
  S`d=3\cdot 4-1\cdot 2 \\ =12-2 \\ =14`,
  S`y=\cos 2x \\ =2\cos^2x+1`,
  S`6k-4=2k+8 \\ 4k=4`,
];

const alarms = (block) => checkNote(`\\[\\begin{aligned}${block}\\end{aligned}\\]`).filter((m) => m.result === "differs");

test("no alarm on correct maths from real courses", () => {
  const all = Object.values(CORRECT).flat();
  assert.ok(all.length >= 60);
  assert.deepEqual(all.filter((b) => alarms(b).length).map((b) => [b, alarms(b)[0].words]), []);
});

test("every block with one slip gets one alarm", () => {
  assert.ok(SLIPS.length >= 25);
  assert.deepEqual(SLIPS.filter((b) => alarms(b).length !== 1).map((b) => [b, alarms(b).map((m) => m.row)]), []);
});
